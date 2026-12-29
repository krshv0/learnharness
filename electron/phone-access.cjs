"use strict";

/**
 * PHONE ACCESS — the desktop app's own server, reachable from the owner's
 * phone at https://<machine>.<tailnet>.ts.net/m.
 *
 *   phone ─(Tailscale, HTTPS)→ `tailscale serve` → gate (127.0.0.1) → server
 *
 * The app's server only answers API calls that carry this launch's desktop
 * secret. The gate adds it, so every request is checked first:
 *   - it must be addressed to this machine's ts.net name (blocks DNS
 *     rebinding and web pages on this computer calling the port directly);
 *   - it must come from the Tailscale account this computer is signed in to.
 *     `tailscale serve` sets Tailscale-User-Login itself and strips copies
 *     sent by clients; Funnel (public) and tagged devices carry none;
 *   - it must carry a paired phone's token (phone-pairing.cjs): any program
 *     on this computer, another user's included, can call the port and make
 *     up the headers above;
 *   - writes must be same-origin.
 * The secret is added on the last hop only and never leaves this computer.
 * Like the desktop secret, this is not a boundary against other programs
 * already running as the same OS user. While the app is closed, another user
 * of this computer could also take the port and receive what the phone sends.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { PAIR_PAGE, PAIR_PAGE_HEADERS, PAIR_PATH, createPairing, tokenCookie, tokenIn, withoutToken } = require("./phone-pairing.cjs");

const DESKTOP_HEADER = "x-learnharness-desktop";
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Fixed, so the address Tailscale forwards to survives restarts. */
const GATE_PORT = 47321;
/** scripts/serve-tailscale.*'s port: the app may take that mapping over. */
const SCRIPT_PORT = 3000;
/** Exact addresses an unpaired phone may read: nothing personal. The app also
 * checks the first one to tell "not paired" from "out of reach". */
const OPEN = new Set(["/manifest.webmanifest", "/pwa/icon-192.png", "/pwa/icon-512.png"]);
const MAX_PAIR_BODY = 256;
const COMMAND_TIMEOUT_MS = 20_000;
const CHECK_EVERY_MS = 60_000;

// ─── The gate ───────────────────────────────────────────────────────────

/** Why a request may not pass, or undefined. Pure. */
function gateRefusal({ method, headers }, { host, login }) {
	if (!host || !login) return "Phone access is not ready.";
	if (String(headers.host ?? "").toLowerCase() !== host) return "This address is not allowed.";
	const user = headers["tailscale-user-login"];
	if (typeof user !== "string" || user.toLowerCase() !== login) return "Only devices signed in to the owner's Tailscale account can use LearnHarness.";
	if (READ_METHODS.has(String(method).toUpperCase())) return;
	const site = headers["sec-fetch-site"], origin = headers.origin;
	if ((site !== undefined && site !== "same-origin") || (origin !== undefined && origin !== `https://${host}`)) return "Cross-site requests are not allowed.";
}

/** Headers for the app's server. Client-supplied copies of the desktop
 * secret, proxy and identity headers never pass. Pure. */
function upstreamHeaders(headers, { port, secret }) {
	const next = {};
	for (const [name, value] of Object.entries(headers)) {
		if (name === DESKTOP_HEADER || name === "forwarded" || name.startsWith("x-forwarded-") || name.startsWith("tailscale-")) continue;
		next[name] = value;
	}
	if (next.cookie !== undefined && !(next.cookie = withoutToken(next.cookie))) delete next.cookie;
	next.host = `127.0.0.1:${port}`;
	if (next.origin !== undefined) next.origin = `http://127.0.0.1:${port}`;
	next[DESKTOP_HEADER] = secret;
	return next;
}

function sendJSON(res, status, body, headers = {}) {
	res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
	res.end(JSON.stringify(body));
}

function pair(req, res, pairing) {
	if (req.method === "GET") { req.resume(); res.writeHead(200, PAIR_PAGE_HEADERS); res.end(PAIR_PAGE); return; }
	if (req.method !== "POST") { req.resume(); sendJSON(res, 405, { error: "Not allowed." }, { allow: "GET, POST" }); return; }
	let body = "";
	req.setEncoding("utf8");
	req.on("error", () => res.destroy());
	req.on("data", (chunk) => { if (body.length <= MAX_PAIR_BODY) body += chunk; });
	req.on("end", () => {
		let code, token;
		try { code = body.length <= MAX_PAIR_BODY ? JSON.parse(body)?.code : undefined; } catch { /* not a code */ }
		try { token = typeof code === "string" ? pairing.redeem(code) : undefined; }
		catch { sendJSON(res, 500, { error: "This phone could not be saved." }); return; }
		if (!token) sendJSON(res, 403, { error: "That code is wrong or has expired." });
		else sendJSON(res, 200, { ok: true }, { "set-cookie": tokenCookie(token) });
	});
}

function createGate({ upstream, identity, pairing }) {
	const server = http.createServer((req, res) => {
		const refusal = gateRefusal(req, identity());
		if (refusal) {
			req.resume();
			sendJSON(res, 403, { error: refusal });
			return;
		}
		const address = String(req.url).split("?")[0];
		if (address === PAIR_PATH) { pair(req, res, pairing); return; }
		const paired = pairing.accepts(req.headers.cookie);
		if (!paired && !(READ_METHODS.has(req.method) && OPEN.has(req.url))) {
			req.resume();
			if (req.method === "GET" && req.headers["sec-fetch-mode"] === "navigate") { res.writeHead(303, { location: PAIR_PATH, "cache-control": "no-store" }); res.end(); }
			else sendJSON(res, 401, { error: "This phone isn't connected to LearnHarness yet.", code: "phone_not_paired" });
			return;
		}
		const target = upstream();
		const forward = http.request({ host: "127.0.0.1", port: target.port, method: req.method, path: req.url, headers: upstreamHeaders(req.headers, target) }, (up) => {
			const headers = { ...up.headers };
			// Opening the app renews the phone's cookie before browsers drop it.
			if (paired && address === "/m") headers["set-cookie"] = [...(headers["set-cookie"] ?? []), tokenCookie(tokenIn(req.headers.cookie))];
			res.writeHead(up.statusCode ?? 502, headers);
			up.on("error", () => res.destroy());
			up.pipe(res);
		});
		forward.on("error", () => {
			if (res.headersSent) { res.destroy(); return; }
			res.writeHead(502, { "content-type": "text/plain" });
			res.end("LearnHarness is not running on your computer.");
		});
		req.on("error", () => forward.destroy());
		res.on("close", () => forward.destroy());
		req.pipe(forward);
	});
	// The app has no WebSocket endpoints.
	server.on("upgrade", (_req, socket) => socket.destroy());
	return server;
}

// ─── Tailscale ──────────────────────────────────────────────────────────

function findTailscale({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
	const known = platform === "darwin"
		? ["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
		: platform === "win32" ? [path.join(env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe")]
			: ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];
	return known.find((file) => exists(file)) ?? null;
}

/** This machine's ts.net name and signed-in account, or a problem code. Pure. */
function readIdentity(status) {
	if (status?.BackendState !== "Running") return { problem: status?.BackendState === "NeedsLogin" ? "signed-out" : "stopped" };
	const self = status.Self ?? {};
	const host = String(self.DNSName ?? "").replace(/\.$/, "").toLowerCase();
	const login = String(status.User?.[String(self.UserID)]?.LoginName ?? "").toLowerCase();
	if (!host.endsWith(".ts.net")) return { problem: "no-name" };
	if (!login || login === "tagged-devices") return { problem: "tagged" };
	return { host, login };
}

/** May the app use https://<host>/ in this serve configuration? Pure. */
function serveConflict(config, host, ownPort) {
	const root = config?.Web?.[`${host}:443`]?.Handlers?.["/"];
	if (config?.AllowFunnel?.[`${host}:443`]) return "funnel";
	if (config?.TCP?.["443"]?.TCPForward) return "in-use";
	if (!root) return null;
	const ours = [ownPort, SCRIPT_PORT].flatMap((port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
	return ours.includes(String(root.Proxy ?? "").replace(/\/$/, "")) ? null : "in-use";
}

/** Linux lets only root, or the operator root named, change what is served. Pure. */
function serveFailure(output, platform) {
	return platform === "linux" && /access denied|--operator/i.test(output) ? "permission" : "failed";
}

const ENABLE_URL = /https:\/\/login\.tailscale\.com\/[^\s"']+/;

/** Runs one tailscale command. `onOutput` sees combined output as it grows. */
function runTailscale(file, args, { timeout = COMMAND_TIMEOUT_MS, onOutput, signal } = {}) {
	return new Promise((resolve) => {
		let stdout = "", output = "", settled = false, timer;
		// The macOS app's binary is also the menu-bar app; this makes it a CLI.
		const child = spawn(file, args, { env: { ...process.env, TAILSCALE_BE_CLI: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		const stop = () => child.kill();
		const finish = (code) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
			resolve({ code, stdout, output });
		};
		const extend = () => { clearTimeout(timer); timer = undefined; };
		if (timeout) timer = setTimeout(() => { stop(); finish(null); }, timeout);
		const read = (chunk) => { output = (output + chunk).slice(-20_000); onOutput?.(output, extend); };
		child.stdout.on("data", (chunk) => { stdout += chunk; read(chunk); });
		child.stderr.on("data", read);
		child.on("error", () => finish(null));
		child.on("close", finish);
		if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
	});
}

// ─── The controller ─────────────────────────────────────────────────────

/** Whether the switch is on, and the paired phones' token hashes:
 * device-local, next to the app's other files. */
function preferenceStore(file) {
	const load = () => {
		let saved;
		try { saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first use */ }
		return { enabled: saved?.enabled === true, phones: Array.isArray(saved?.phones) ? saved.phones.filter((value) => typeof value === "string") : [] };
	};
	const save = (change) => {
		const temporary = `${file}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, JSON.stringify({ version: 1, ...load(), ...change }), { mode: 0o600 });
		fs.renameSync(temporary, file);
	};
	return {
		read: () => load().enabled,
		write: (enabled) => save({ enabled }),
		readPhones: () => load().phones,
		writePhones: (phones) => save({ phones }),
	};
}

/**
 * status: "off" | "starting" | "on" | "approve" | "problem"
 * problem: "not-installed" | "signed-out" | "stopped" | "no-name" | "tagged"
 *        | "in-use" | "funnel" | "port" | "permission" | "failed"
 */
function createPhoneAccess({ store, upstream, onChange = () => {}, log = () => {}, locate = findTailscale, run = runTailscale, gatePort = GATE_PORT, checkEvery = CHECK_EVERY_MS, platform = process.platform }) {
	let enabled = store.read();
	let state = { status: "off", problem: null, url: null };
	let approvalURL = null;
	let identity = { host: null, login: null };
	let gate = null, timer = null, attempt = null, closed = false;
	const port = () => gate?.address()?.port ?? gatePort;

	const pairing = createPairing({ load: store.readPhones, save: store.writePhones, onChange: () => onChange(snapshot()) });
	/** `code` is shown only in the app's own window. */
	const snapshot = () => ({ enabled, ...state, phones: pairing.phones(), code: pairing.code() });
	const set = (status, extra = {}) => {
		const next = { status, problem: null, url: null, ...extra };
		if (next.status === state.status && next.problem === state.problem && next.url === state.url) return;
		state = next;
		log(`phone access: ${status}${next.problem ? ` (${next.problem})` : ""}`);
		onChange(snapshot());
	};

	const openGate = () => gate ? Promise.resolve(true) : new Promise((resolve) => {
		const server = createGate({ upstream, identity: () => identity, pairing });
		server.once("error", () => resolve(false));
		server.listen(gatePort, "127.0.0.1", () => { gate = server; resolve(true); });
	});
	const closeGate = () => {
		identity = { host: null, login: null };
		gate?.close();
		gate?.closeAllConnections?.();
		gate = null;
	};

	async function connect(signal) {
		const live = () => !signal.aborted && enabled && !closed;
		const problem = (code) => { if (live()) { identity = { host: null, login: null }; set("problem", { problem: code }); } };
		const file = locate();
		if (!file) return problem("not-installed");
		const status = await run(file, ["status", "--json"], { signal });
		if (!live()) return;
		let parsed;
		try { parsed = JSON.parse(status.stdout); } catch { return problem("stopped"); }
		const found = readIdentity(parsed);
		if (found.problem) return problem(found.problem);
		if (!await openGate()) return problem("port");
		if (!live()) return closed || !enabled ? closeGate() : undefined;
		const current = await run(file, ["serve", "status", "--json"], { signal });
		if (!live()) return;
		let config = {};
		try { config = JSON.parse(current.stdout) ?? {}; } catch { /* nothing served yet */ }
		const conflict = serveConflict(config, found.host, port());
		if (conflict) return problem(conflict);
		const target = `http://127.0.0.1:${port()}`;
		if (config.Web?.[`${found.host}:443`]?.Handlers?.["/"]?.Proxy !== target) {
			// The first time on a tailnet, tailscale prints an approval link and
			// waits; it continues by itself once the owner approves.
			const served = await run(file, ["serve", "--bg", "--https=443", target], { signal, onOutput: (output, extend) => {
				const link = ENABLE_URL.exec(output)?.[0];
				if (!link || !live()) return;
				extend();
				approvalURL = link;
				set("approve");
			} });
			if (!live()) return;
			if (served.code !== 0) { log(`phone access: tailscale serve failed: ${served.output.trim().slice(-300)}`); return problem(serveFailure(served.output, platform)); }
		}
		approvalURL = null;
		identity = found;
		set("on", { url: `https://${found.host}` });
	}

	/** One attempt at a time; a newer one replaces an attempt still waiting. */
	function check({ restart = false } = {}) {
		if (!enabled || closed) return Promise.resolve();
		if (attempt && !restart) return attempt.done;
		attempt?.controller.abort();
		const controller = new AbortController();
		const own = { controller };
		own.done = connect(controller.signal)
			.catch((error) => { log(`phone access: ${error?.stack ?? error}`); if (!controller.signal.aborted && enabled) set("problem", { problem: "failed" }); })
			.finally(() => { if (attempt === own) attempt = null; });
		attempt = own;
		return own.done;
	}

	/** Remove only our own mapping: the owner may serve something else there. */
	async function unserve() {
		const file = locate();
		if (!file) return;
		const own = `http://127.0.0.1:${port()}`;
		const current = await run(file, ["serve", "status", "--json"]);
		let config;
		try { config = JSON.parse(current.stdout); } catch { return; }
		const mine = Object.entries(config?.Web ?? {}).find(([name, site]) => name.endsWith(":443") && site?.Handlers?.["/"]?.Proxy === own)?.[1];
		if (!mine || enabled) return;
		const alone = Object.keys(mine.Handlers).length === 1;
		await run(file, ["serve", "--https=443", ...(alone ? [] : ["--set-path=/"]), "off"]);
	}

	function watch() {
		clearInterval(timer);
		timer = setInterval(() => void check(), checkEvery);
		timer.unref?.();
	}

	return {
		status: snapshot,
		enabled: () => enabled && !closed,
		approvalURL: () => approvalURL,
		check,
		start() {
			if (!enabled) return Promise.resolve();
			set("starting"); watch();
			return check();
		},
		async setEnabled(next) {
			if (typeof next !== "boolean" || next === enabled) return snapshot();
			store.write(next);
			enabled = next;
			if (next) { set("starting"); watch(); void check({ restart: true }); return snapshot(); }
			clearInterval(timer);
			attempt?.controller.abort(); attempt = null;
			approvalURL = null;
			pairing.cancel();
			await unserve().catch(() => {});
			if (!enabled) { closeGate(); set("off"); }
			return snapshot();
		},
		retry() {
			if (enabled && state.status === "problem") { set("starting"); void check({ restart: true }); }
			return snapshot();
		},
		/** Show a one-time code for a new phone. */
		pair() { if (state.status === "on") pairing.begin(); return snapshot(); },
		cancelPair() { pairing.cancel(); return snapshot(); },
		/** Disconnect every phone, those with an open connection included. */
		unpair() { pairing.clear(); gate?.closeAllConnections?.(); return snapshot(); },
		/** App quit: stop answering. The Tailscale mapping stays for the next
		 * launch; with nothing listening the phone just can't connect. */
		close() {
			closed = true;
			pairing.cancel();
			clearInterval(timer);
			attempt?.controller.abort(); attempt = null;
			closeGate();
		},
	};
}

/** Keeps the computer from idle-sleeping while phone access is switched on
 * and it is plugged in. The display may still turn off. */
function createKeepAwake({ blocker, power }) {
	let id = null, wanted = false;
	const apply = () => {
		const hold = wanted && !power.isOnBatteryPower();
		if (hold && id === null) id = blocker.start("prevent-app-suspension");
		else if (!hold && id !== null) { blocker.stop(id); id = null; }
	};
	power.on("on-ac", apply);
	power.on("on-battery", apply);
	return { set(next) { wanted = next; apply(); }, active: () => id !== null };
}

module.exports = { DESKTOP_HEADER, GATE_PORT, createGate, createKeepAwake, createPhoneAccess, findTailscale, gateRefusal, preferenceStore, readIdentity, serveConflict, serveFailure, upstreamHeaders };
