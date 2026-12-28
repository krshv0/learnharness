import assert from "node:assert/strict";
import { test } from "node:test";
import { PhoneData, UNREACHABLE, sameReply, withPending } from "../components/mobile/offline/phone-data.ts";
import { memoryStore } from "../components/mobile/offline/phone-store.ts";
import { screenForPath } from "../components/mobile/mobile-app.tsx";

type Chat = { id: string; title: string; updatedAt: string; titleAt?: string; busy?: boolean; messages: unknown[] };

/** A computer with the server's rename and delete rules. */
function computer() {
	const c = {
		up: true, closed: false, unpaired: false, now: Date.parse("2026-12-23T10:00:00.000Z"), log: [] as string[], changed: [] as string[],
		chats: new Map<string, Chat>(), graph: { nodes: ["a"], positions: { a: [0, 0] } } as Record<string, unknown>, settings: { theme: "dark" } as Record<string, unknown>,
	};
	const add = (id: string, updatedAt = "2026-12-20T00:00:00.000Z") => c.chats.set(id, { id, title: `Title ${id}`, updatedAt, messages: [id] });
	add("one"); add("two");
	const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
	const server: typeof fetch = async (input, init) => {
		const url = new URL(String(input), "https://mac"), method = init?.method ?? "GET";
		if (!c.up) throw new TypeError("Failed to fetch");
		if (c.closed) return new Response("bad gateway", { status: 502 });
		if (c.unpaired && url.pathname !== "/manifest.webmanifest") return reply({ code: "phone_not_paired" }, 401);
		if (url.pathname !== "/manifest.webmanifest") c.log.push(`${method} ${url.pathname}`);
		if (url.pathname === "/api/chats") return reply({ chats: [...c.chats.values()].map(({ messages: _messages, ...chat }) => ({ busy: false, compacting: false, ...chat })) });
		const id = /^\/api\/chats\/(\w+)$/.exec(url.pathname)?.[1];
		if (id) {
			const chat = c.chats.get(id);
			if (!chat) return reply({ error: "Not found" }, 404);
			if (method === "PUT") {
				const body = JSON.parse(String(init!.body));
				if (!(chat.titleAt && chat.titleAt > body.at)) { chat.title = body.title; chat.titleAt = body.at; }
				return reply({ title: chat.title });
			}
			if (method === "DELETE") {
				const since = url.searchParams.get("unchangedSince");
				if (since && chat.updatedAt > since) return reply({ code: "session_changed", error: "changed" }, 409);
				c.chats.delete(id); return reply({ ok: true, graphRevision: 2 });
			}
			return reply({ ...chat, turnInFlight: false });
		}
		if (url.pathname === "/api/graph") return reply(c.graph);
		if (url.pathname === "/api/settings/appearance") { c.settings = JSON.parse(String(init!.body)); return reply({ ok: true }); }
		if (url.pathname === "/api/settings") return reply({ settings: c.settings });
		return reply({});
	};
	const store = memoryStore();
	const start = () => new PhoneData({ store, fetch: server, now: () => c.now, changed: (url) => c.changed.push(url) });
	return Object.assign(c, { store, start });
}
const list = async (phone: PhoneData) => ((await (await phone.handle("/api/chats")!).json()) as { chats: Chat[] }).chats;
const idle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("after one sync, lists, sessions, the graph and settings open without the computer", async () => {
	const c = computer(); await c.start().sync();
	c.up = false;
	const phone = c.start(); // the app was closed and opened again
	assert.deepEqual((await list(phone)).map((chat) => chat.id), ["one", "two"]);
	assert.deepEqual((await phone.savedChat("two"))?.messages, ["two"]);
	assert.deepEqual(((await (await phone.handle("/api/graph")!).json()) as { nodes: string[] }).nodes, ["a"]);
	assert.deepEqual(((await (await phone.handle("/api/settings")!).json()) as object), { settings: { theme: "dark" } });
	await idle();
	assert.equal(phone.status().state, "offline");
});

test("a sync downloads only sessions that changed and drops deleted ones", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.chats.get("one")!.updatedAt = "2026-12-23T00:00:00.000Z"; c.chats.delete("two"); c.log = [];
	await phone.sync();
	assert.deepEqual(c.log.filter((line) => line.startsWith("GET /api/chats/")), ["GET /api/chats/one"]);
	assert.equal(await phone.savedChat("two"), undefined);
	assert.equal(phone.status().savedChats, 1);
});

test("a saved copy shows at once and announces a difference exactly once", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.chats.get("one")!.title = "Renamed on the Mac"; c.now += 60_000; c.changed = [];
	assert.equal((await list(phone))[0]!.title, "Title one", "no waiting for the computer");
	await idle();
	assert.deepEqual(c.changed, ["/api/chats"]);
	assert.equal((await list(phone))[0]!.title, "Renamed on the Mac");
	c.now += 60_000; await list(phone); await idle();
	assert.deepEqual(c.changed, ["/api/chats"]);
});

test("moved graph nodes don't count as a changed graph", () => {
	assert.equal(sameReply("/api/graph", '{"nodes":[1],"positions":{"a":1}}', '{"nodes":[1],"positions":{"a":2}}'), true);
	assert.equal(sameReply("/api/graph", '{"nodes":[1]}', '{"nodes":[1,2]}'), false);
	assert.equal(sameReply("/api/settings", '{"a":1}', '{"a":2}'), false);
});

test("an offline rename shows here now and reaches the computer later", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.up = false;
	const reply = await phone.handle("/api/chats/one", { method: "PUT", body: JSON.stringify({ title: "Mine" }) })!;
	assert.equal(reply.ok, true);
	assert.equal((await list(phone))[0]!.title, "Mine");
	assert.equal((await phone.savedChat("one"))?.title, "Mine");
	assert.equal(phone.status().pending.length, 1);
	c.up = true; await phone.sync();
	assert.equal(c.chats.get("one")!.title, "Mine");
	assert.equal(phone.status().pending.length, 0);
});

test("a newer rename on the computer beats an older offline one", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.up = false; await phone.handle("/api/chats/one", { method: "PUT", body: JSON.stringify({ title: "Older" }) });
	Object.assign(c.chats.get("one")!, { title: "Newer", titleAt: new Date(c.now + 1000).toISOString() });
	c.up = true; await phone.sync();
	assert.equal(c.chats.get("one")!.title, "Newer");
	assert.equal((await list(phone))[0]!.title, "Newer");
});

test("an offline deletion is sent when nothing changed", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.up = false;
	assert.equal((await phone.handle("/api/chats/one?mode=preserve-graph", { method: "DELETE" })!).ok, true);
	assert.deepEqual((await list(phone)).map((chat) => chat.id), ["two"]);
	assert.equal(c.chats.size, 2);
	c.up = true; await phone.sync();
	assert.deepEqual([...c.chats.keys()], ["two"]);
	assert.equal(phone.status().pending.length, 0);
});

test("an offline deletion waits for an answer when the session has new messages", async () => {
	for (const remove of [false, true]) {
		const c = computer(); const phone = c.start(); await phone.sync();
		c.up = false; await phone.handle("/api/chats/one?mode=preserve-graph", { method: "DELETE" });
		c.chats.get("one")!.updatedAt = "2026-12-23T09:00:00.000Z"; c.up = true; await phone.sync(); await phone.sync();
		assert.equal(c.chats.has("one"), true);
		const [held] = phone.status().pending;
		assert.equal(held?.kind === "delete" && held.held, true);
		assert.equal((await list(phone)).length, 2, "visible again while it waits");
		await phone.resolveHeld("one", remove);
		assert.equal(c.chats.has("one"), !remove);
		assert.equal(phone.status().pending.length, 0);
	}
});

test("a message is never queued: it fails quickly and says it is kept", async () => {
	for (const down of ["up", "closed"] as const) {
		const c = computer(); const phone = c.start(); await phone.sync();
		c[down] = down === "closed"; c.now += 60_000; c.log = [];
		await assert.rejects(phone.handle("/api/chat", { method: "POST", body: "{}" })!, { message: UNREACHABLE });
		c.up = true; c.closed = false; await phone.sync();
		assert.equal(c.log.some((line) => line.includes("/api/chat ") || line.endsWith("/api/chat")), false);
	}
});

test("a live session read never falls back to an old copy", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.up = false;
	await assert.rejects(phone.handle("/api/chats/one")!, { message: UNREACHABLE });
});

test("saving settings from an outdated screen is refused, not written over newer ones", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.settings = { theme: "set on the Mac" }; c.now += 60_000;
	await phone.handle("/api/settings"); // the screen opens on the old copy
	const save = await phone.handle("/api/settings/appearance", { method: "PUT", body: JSON.stringify({ theme: "phone" }) })!;
	assert.equal(save.status, 409);
	assert.deepEqual(c.settings, { theme: "set on the Mac" });
	const again = await phone.handle("/api/settings/appearance", { method: "PUT", body: JSON.stringify({ theme: "phone" }) })!;
	assert.equal(again.ok, true);
	assert.deepEqual(await (await phone.handle("/api/settings")!).json(), { settings: { theme: "phone" } }, "reads its own write");
});

test("clearing removes copies and waiting changes", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.up = false; await phone.handle("/api/chats/one", { method: "PUT", body: JSON.stringify({ title: "x" }) });
	await phone.clear();
	assert.equal(await phone.savedChat("one"), undefined);
	assert.deepEqual(await c.store.pending(), []);
	await assert.rejects(phone.handle("/api/chats")!);
});

test("other requests are left to the browser", () => {
	const phone = computer().start();
	assert.equal(phone.handle("/_next/static/x.js"), undefined);
	assert.deepEqual(withPending([], []), []);
});

test("phone addresses map to screens", () => {
	assert.deepEqual(["/m", "/m/graph", "/m/settings", "/m/chat/new", "/m/chat", "/m/x", "/m/chat/a/b"].map((path) => screenForPath(path).name),
		["sessions", "graph", "settings", "new", "missing", "missing", "missing"]);
	assert.deepEqual(screenForPath("/m/chat/chat_1-a"), { name: "chat", id: "chat_1-a" });
});

test("a phone the computer doesn't know keeps its copy, and catches up once connected", async () => {
	const c = computer(); const phone = c.start(); await phone.sync();
	c.unpaired = true; await phone.sync();
	assert.equal(phone.status().state, "unpaired");
	assert.deepEqual((await list(phone)).map((chat) => chat.id), ["one", "two"]);
	assert.equal((await phone.handle("/api/chats/one", { method: "PUT", body: JSON.stringify({ title: "Renamed" }) })!).status, 200);
	assert.equal(phone.status().pending.length, 1);
	await assert.rejects(phone.handle("/api/chat", { method: "POST" })!, /isn’t connected to your computer/);
	c.unpaired = false; await phone.sync();
	assert.equal(phone.status().state, "synced");
	assert.equal(c.chats.get("one")!.title, "Renamed");
});
