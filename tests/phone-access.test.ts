import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

const { createGate, createKeepAwake, createPhoneAccess, gateRefusal, readIdentity, serveConflict, upstreamHeaders } = createRequire(import.meta.url)("../electron/phone-access.cjs");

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
	const next = upstreamHeaders({ ...own, origin: `https://${HOST}`, "x-learnharness-desktop": "guess", "x-forwarded-host": "evil", forwarded: "x", cookie: "a=b" }, { port: 5000, secret: "s" });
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
	const gate = createGate({ upstream: () => ({ port: (app.address() as AddressInfo).port, secret: "s3cret" }), identity: () => identity });
	await new Promise<void>((done) => gate.listen(0, "127.0.0.1", done));
	t.after(() => { gate.closeAllConnections(); gate.close(); app.closeAllConnections(); app.close(); });
	const get = (headers: http.OutgoingHttpHeaders) => new Promise<http.IncomingMessage>((done, fail) => http.get({ port: gate.address().port, host: "127.0.0.1", path: "/api/events", headers }, done).on("error", fail));

	const refused = await get({ host: HOST });
	assert.equal(refused.statusCode, 403);
	refused.resume();
	assert.deepEqual(seen, {}, "a refused request never reaches the app");

	const reply = await get(own);
	assert.equal(reply.headers["x-learnharness-desktop"], undefined);
	const first = await new Promise<string>((done) => reply.once("data", (chunk) => done(String(chunk))));
	assert.equal(first, "data: first\n\n", "arrives before the reply ends");
	assert.equal(seen["x-learnharness-desktop"], "s3cret");
	finish();
	reply.resume();
	await new Promise((done) => reply.once("end", done));
});

function fixture({ backend = "Running", serve = {} as object, approve }: { backend?: string; serve?: object; approve?: Promise<void> } = {}) {
	const f = { saved: false, config: serve as any, backend, commands: [] as string[], states: [] as string[] };
	const run = async (_file: string, args: string[], options: any = {}) => {
		const line = args.join(" ");
		f.commands.push(line);
		if (line === "status --json") return { code: 0, stdout: JSON.stringify({ BackendState: f.backend, Self: { UserID: 7, DNSName: `${HOST}.` }, User: { 7: { LoginName: LOGIN } } }) };
		if (line === "serve status --json") return { code: 0, stdout: JSON.stringify(f.config) };
		if (line.endsWith("off")) { f.config = {}; return { code: 0, stdout: "" }; }
		if (approve) { options.onOutput("To enable, visit:\n https://login.tailscale.com/f/serve?node=x\n", () => {}); await approve; }
		f.config = { Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: args.at(-1) } } } } };
		return { code: 0, stdout: "", output: "" };
	};
	const access = createPhoneAccess({
		store: { read: () => f.saved, write: (next: boolean) => { f.saved = next; } }, upstream: () => ({ port: 1, secret: "s" }),
		onChange: (state: { status: string }) => f.states.push(state.status), locate: () => "tailscale", run, gatePort: 0, checkEvery: 1e6,
	});
	return Object.assign(f, { access });
}

test("switching on shares the app and switching off removes only that", async (t) => {
	const f = fixture();
	t.after(() => f.access.close());
	await f.access.setEnabled(true); await f.access.check();
	assert.deepEqual(f.access.status(), { enabled: true, status: "on", problem: null, url: `https://${HOST}/m` });
	assert.equal(f.saved, true);
	await f.access.setEnabled(false);
	assert.deepEqual(f.access.status(), { enabled: false, status: "off", problem: null, url: null });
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
