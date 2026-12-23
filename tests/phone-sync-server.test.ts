import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.LH_DATA_DIR = mkdtempSync(path.join(tmpdir(), "lh-phone-sync-"));
const { createChat, deleteChatSession, stores } = await import("../src/server/index.ts");

test("the later rename wins, whichever arrives last", () => {
	const { id } = createChat("First");
	const rename = (title: string, at?: string) => stores.chatStore.renameChat(id, title, at).title;
	assert.equal(rename("On the Mac"), "On the Mac");
	assert.equal(rename("Older, from a phone", "2020-01-01T00:00:00.000Z"), "On the Mac");
	assert.equal(rename("Fast clock", "2999-01-01T00:00:00.000Z"), "Fast clock");
	assert.equal(rename("After it"), "After it", "a wrong clock can't block later renames");
});

test("a deletion based on an older copy is refused", async () => {
	const { id, updatedAt } = createChat("Kept");
	const refused = await deleteChatSession(id, "preserve-graph", "2020-01-01T00:00:00.000Z");
	assert.equal(!refused.ok && refused.code, "session_changed");
	assert.ok(stores.chatStore.getChat(id));
	assert.equal((await deleteChatSession(id, "preserve-graph", updatedAt)).ok, true);
	assert.equal(stores.chatStore.getChat(id), null);
});
