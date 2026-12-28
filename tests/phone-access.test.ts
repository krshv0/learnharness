import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

const { createGate, createKeepAwake, createPhoneAccess, gateRefusal, preferenceStore, readIdentity, serveConflict, serveFailure, upstreamHeaders } = createRequire(import.meta.url)("../electron/phone-access.cjs");
const { COOKIE, createPairing } = createRequire(import.meta.url)("../electron/phone-pairing.cjs");
/** Pairing kept in memory. */
const pairingFixture = (over: object = {}) => {
	const f = { saved: [] as string[] };
	return Object.assign(f, { pairing: createPairing({ load: () => f.saved, save: (next: string[]) => { f.saved = next; }, ...over }) });
};
const pairPhone = (pairing: any): string => { pairing.begin(); return `${COOKIE}=${pairing.redeem(pairing.code())}`; };

const HOST = "mac.tail1.ts.net", LOGIN = "owner@example.com";
const identity = { host: HOST, login: LOGIN };
const own = { host: HOST, "tailscale-user-login": "Owner@Example.com" };

test("the gate accepts only the owner's account on this machine's address", () => {
	const refused = (method: string, headers: object, who: object = identity) => gateRefusal({ method, headers }, who) !== undefined;
	assert.equal(refused("GET", own), false);
	assert.equal(refused("GET", { host: HOST }), true, "Funnel and tagged devices carry no identity");
	assert.equal(refused("GET", { ...own, "tailscale-user-login": "guest@example.com" }), true);
	assert.equal(refused("GET", { ...own, host: "127.0.0.1:47321" }), true);
	assert.equal(refused("GET", own, { host: null, login: null }), true, "not connected");
	assert.equal(refused("POST", { ...own, origin: `https://${HOST}`, "sec-fetch-site": "same-origin" }), false);
	assert.equal(refused("POST", { ...own, origin: "https://evil.example" }), true);
	assert.equal(refused("DELETE", { ...own, "sec-fetch-site": "cross-site" }), true);
});

test("the desktop secret is added on the last hop and client copies are dropped", () => {
	const next = upstreamHeaders({ ...own, origin: `https://${HOST}`, "x-learnharness-desktop": "guess", "x-forwarded-host": "evil", forwarded: "x", cookie: `a=b; ${COOKIE}=token` }, { port: 5000, secret: "s" });
	assert.deepEqual(next, { host: "127.0.0.1:5000", origin: "http://127.0.0.1:5000", cookie: "a=b", "x-learnharness-desktop": "s" });
});

test("identity and serve configuration map to plain problem codes", () => {
	const status = (over: object = {}) => ({ BackendState: "Running", Self: { UserID: 7, DNSName: `${HOST}.` }, User: { 7: { LoginName: "Owner@example.com" } }, ...over });
	assert.deepEqual(readIdentity(status()), identity);
	assert.equal(readIdentity(status({ BackendState: "NeedsLogin" })).problem, "signed-out");
	assert.equal(readIdentity(status({ BackendState: "Stopped" })).problem, "stopped");
	assert.equal(readIdentity(status({ Self: { UserID: 7, DNSName: "" } })).problem, "no-name");
	assert.equal(readIdentity(status({ User: { 7: { LoginName: "tagged-devices" } } })).problem, "tagged");
	const web = (Proxy: string) => ({ Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy } } } } });
	assert.equal(serveConflict({}, HOST, 47321), null);
	assert.equal(serveConflict(web("http://127.0.0.1:3000"), HOST, 47321), null, "the Terminal script's mapping is taken over");
	assert.equal(serveConflict(web("http://127.0.0.1:8080"), HOST, 47321), "in-use");
	assert.equal(serveConflict({ AllowFunnel: { [`${HOST}:443`]: true } }, HOST, 47321), "funnel");
});

test("the gate streams replies as they are produced and refuses with 403", async (t) => {
	let seen: http.IncomingHttpHeaders = {}, finish = () => {};
	const app = http.createServer((req, res) => {
		seen = req.headers;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write("data: first\n\n");
		finish = () => res.end("data: last\n\n");
	});
	await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
	const { pairing } = pairingFixture();
	const gate = createGate({ upstream: () => ({ port: (app.address() as AddressInfo).port, secret: "s3cret" }), identity: () => identity, pairing });
	await new Promise<void>((done) => gate.listen(0, "127.0.0.1", done));
	t.after(() => { gate.closeAllConnections(); gate.close(); app.closeAllConnections(); app.close(); });
	const get = (headers: http.OutgoingHttpHeaders) => new Promise<http.IncomingMessage>((done, fail) => http.get({ port: gate.address().port, host: "127.0.0.1", path: "/api/events", headers }, done).on("error", fail));

	const refused = await get({ host: HOST });
	assert.equal(refused.statusCode, 403);
	refused.resume();
	assert.deepEqual(seen, {}, "a refused request never reaches the app");

	const reply = await get({ ...own, cookie: pairPhone(pairing) });
	assert.equal(reply.headers["x-learnharness-desktop"], undefined);
	const first = await new Promise<string>((done) => reply.once("data", (chunk) => done(String(chunk))));
	assert.equal(first, "data: first\n\n", "arrives before the reply ends");
	assert.equal(seen["x-learnharness-desktop"], "s3cret");
	finish();
	reply.resume();
	await new Promise((done) => reply.once("end", done));
});

function fixture({ backend = "Running", serve = {} as object, approve, denied = false }: { backend?: string; serve?: object; denied?: boolean; approve?: Promise<void> } = {}) {
	const f = { saved: false, config: serve as any, backend, denied, commands: [] as string[], states: [] as string[] };
	const run = async (_file: string, args: string[], options: any = {}) => {
		const line = args.join(" ");
		f.commands.push(line);
		if (line === "status --json") return { code: 0, stdout: JSON.stringify({ BackendState: f.backend, Self: { UserID: 7, DNSName: `${HOST}.` }, User: { 7: { LoginName: LOGIN } } }) };
		if (line === "serve status --json") return { code: 0, stdout: JSON.stringify(f.config) };
		if (line.endsWith("off")) { f.config = {}; return { code: 0, stdout: "" }; }
		if (approve) { options.onOutput("To enable, visit:\n https://login.tailscale.com/f/serve?node=x\n", () => {}); await approve; }
		if (f.denied) return { code: 1, stdout: "", output: "Access denied: serve config denied" };
		f.config = { Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: args.at(-1) } } } } };
		return { code: 0, stdout: "", output: "" };
	};
	const access = createPhoneAccess({
		store: { read: () => f.saved, write: (next: boolean) => { f.saved = next; }, readPhones: () => [], writePhones: () => {} }, upstream: () => ({ port: 1, secret: "s" }),
		onChange: (state: { status: string }) => f.states.push(state.status), locate: () => "tailscale", run, gatePort: 0, checkEvery: 1e6, platform: "linux",
	});
	return Object.assign(f, { access });
}

test("switching on shares the app and switching off removes only that", async (t) => {
	const f = fixture();
	t.after(() => f.access.close());
	await f.access.setEnabled(true); await f.access.check();
	assert.deepEqual(f.access.status(), { enabled: true, status: "on", problem: null, url: `https://${HOST}`, phones: 0, code: null });
	assert.equal(f.saved, true);
	await f.access.setEnabled(false);
	assert.deepEqual(f.access.status(), { enabled: false, status: "off", problem: null, url: null, phones: 0, code: null });
	assert.equal(f.saved, false);
	assert.deepEqual(f.config, {});
});

test("an address already used for something else is left alone", async (t) => {
	const serve = { Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } } } } };
	const f = fixture({ serve });
	t.after(() => f.access.close());
	await f.access.setEnabled(true); await f.access.check();
	assert.equal(f.access.status().problem, "in-use");
	await f.access.setEnabled(false);
	assert.deepEqual(f.config, serve);
	assert.ok(f.commands.every((line) => line.endsWith("--json")));
});

test("Linux without permission to share gets its own problem", () => {
	const denied = "sending serve config: Access denied: serve config denied\n\nUse 'sudo tailscale serve --bg 3000'.\nTo not require root, use 'sudo tailscale set --operator=$USER' once.\n";
	assert.equal(serveFailure(denied, "linux"), "permission");
	assert.equal(serveFailure("HTTPS is not enabled", "linux"), "failed");
	assert.equal(serveFailure(denied, "win32"), "failed", "the fix is a Linux command");
});

test("a denied share is reported, and works once permission is given", async (t) => {
	const f = fixture({ denied: true });
	t.after(() => f.access.close());
	await f.access.setEnabled(true); await f.access.check();
	assert.equal(f.access.status().problem, "permission");
	f.denied = false; f.access.retry(); await f.access.check();
	assert.equal(f.access.status().status, "on");
});

test("the one-time approval continues by itself", async (t) => {
	let approve = () => {};
	const f = fixture({ approve: new Promise<void>((done) => { approve = done; }) });
	t.after(() => f.access.close());
	await f.access.setEnabled(true);
	const done = f.access.check();
	while (f.access.status().status !== "approve") await new Promise((next) => setImmediate(next));
	assert.equal(f.access.approvalURL(), "https://login.tailscale.com/f/serve?node=x");
	approve(); await done;
	assert.deepEqual(f.states, ["starting", "approve", "on"]);
	assert.equal(f.access.approvalURL(), null);
});

test("a dropped sign-in is reported and recovers on a later check", async (t) => {
	const f = fixture();
	t.after(() => f.access.close());
	await f.access.setEnabled(true); await f.access.check();
	f.backend = "NeedsLogin"; await f.access.check();
	assert.equal(f.access.status().problem, "signed-out");
	f.backend = "Running"; await f.access.check();
	assert.equal(f.access.status().status, "on");
});

test("the computer stays awake only while wanted and plugged in", () => {
	let battery = false, held = 0;
	const power = Object.assign(new EventEmitter(), { isOnBatteryPower: () => battery });
	const keep = createKeepAwake({ power, blocker: { start: () => { held++; return 0; }, stop: () => { held--; } } });
	keep.set(true); keep.set(true);
	assert.equal(held, 1);
	battery = true; power.emit("on-battery");
	assert.equal(held, 0);
	battery = false; power.emit("on-ac");
	assert.equal(held, 1);
	keep.set(false);
	assert.equal(held, 0);
});

/** The gate in front of an app that records what reaches it. */
async function gateFixture(t: { after(cb: () => void): void }) {
	const reached: string[] = [];
	const app = http.createServer((req, res) => { reached.push(`${req.method} ${req.url}`); res.setHeader("set-cookie", "theme=dark"); res.end("app"); });
	await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
	const { pairing } = pairingFixture();
	const gate = createGate({ upstream: () => ({ port: (app.address() as AddressInfo).port, secret: "s3cret" }), identity: () => identity, pairing });
	await new Promise<void>((done) => gate.listen(0, "127.0.0.1", done));
	t.after(() => { gate.closeAllConnections(); gate.close(); app.closeAllConnections(); app.close(); });
	const send = (url: string, { method = "GET", headers = {}, body }: { method?: string; headers?: object; body?: string } = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((done, fail) => {
		const req = http.request({ port: gate.address().port, host: "127.0.0.1", path: url, method, headers: { ...own, ...headers } }, (res) => {
			let text = ""; res.on("data", (chunk) => { text += chunk; }); res.on("end", () => done({ status: res.statusCode!, headers: res.headers, body: text }));
		}).on("error", fail);
		req.end(body);
	});
	return { reached, pairing, send };
}

test("a program on this computer that makes up Tailscale's headers gets nothing", async (t) => {
	const { reached, pairing, send } = await gateFixture(t);
	pairPhone(pairing);
	for (const [url, method] of [["/api/chats", "GET"], ["/api/chats/x", "DELETE"], ["/", "GET"], ["/m", "GET"], ["/pwa/../api/chats", "GET"], ["/manifest.webmanifest/../api/chats", "GET"], ["/phone-pair/../api/chats", "GET"], ["//api/chats", "GET"]] as const) {
		const reply = await send(url, { method, headers: { cookie: `${COOKIE}=made-up` } });
		assert.equal(reply.status, 401, `${method} ${url}`);
		assert.equal(JSON.parse(reply.body).code, "phone_not_paired");
	}
	assert.deepEqual(reached, []);
	const page = await send("/m/chat/x", { headers: { "sec-fetch-mode": "navigate" } });
	assert.deepEqual([page.status, page.headers.location], [303, "/phone-pair"]);
	assert.equal((await send("/manifest.webmanifest")).status, 200, "lets an unpaired phone see the computer is there");
});

test("a phone pairs once with the code and is let in from then on", async (t) => {
	const { reached, pairing, send } = await gateFixture(t);
	const redeem = (code: unknown, headers: object = {}) => send("/phone-pair", { method: "POST", headers, body: JSON.stringify({ code }) });
	assert.match((await send("/phone-pair")).body, /Connect this phone/);
	assert.equal((await redeem("")).status, 403, "no code is being shown");
	pairing.begin();
	const code: string = pairing.code();
	assert.equal((await redeem(code, { origin: "https://evil.example" })).status, 403);
	assert.equal((await redeem("x".repeat(500))).status, 403);
	const reply = await redeem(` ${code.toLowerCase().replace("-", "")} `);
	assert.equal(reply.status, 200);
	const cookie = reply.headers["set-cookie"]![0]!;
	assert.match(cookie, /Path=\/; .*Secure; HttpOnly; SameSite=Lax/);
	assert.equal((await redeem(code)).status, 403, "the code works once");
	const headers = { cookie: cookie.split(";")[0] };
	assert.equal((await send("/api/chats", { headers })).status, 200);
	assert.deepEqual((await send("/m", { headers })).headers["set-cookie"], ["theme=dark", cookie], "opening the app renews it");
	pairing.clear();
	assert.equal((await send("/api/chats", { headers })).status, 401);
	assert.deepEqual(reached, ["GET /api/chats", "GET /m"]);
});

test("a code stops working after ten minutes or ten wrong guesses", () => {
	let now = 0;
	const { pairing } = pairingFixture({ now: () => now });
	pairing.begin();
	const late = pairing.code(); now = 10 * 60_000;
	assert.equal(pairing.code(), null);
	assert.equal(pairing.redeem(late), undefined);
	pairing.begin();
	const guessed = pairing.code();
	for (let i = 0; i < 10; i++) assert.equal(pairing.redeem("AAAA-AAA0"), undefined);
	assert.equal(pairing.redeem(guessed), undefined);
	assert.equal(pairing.phones(), 0);
});

test("paired phones survive a restart and the switch, and are saved as hashes", (t) => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phone-"));
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	const file = path.join(directory, "phone-access.json");
	fs.writeFileSync(file, JSON.stringify({ version: 1, enabled: true }));
	const open = () => { const store = preferenceStore(file); return { store, pairing: createPairing({ load: store.readPhones, save: store.writePhones }) }; };
	const cookie = pairPhone(open().pairing);
	const { store, pairing } = open();
	assert.equal(store.read(), true);
	store.write(false);
	assert.equal(pairing.accepts(`a=b; ${cookie}`), true);
	assert.equal(open().pairing.accepts(cookie), true);
	assert.ok(!fs.readFileSync(file, "utf8").includes(cookie.split("=")[1]!));
});
