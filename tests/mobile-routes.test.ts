import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isMobilePath, toDesktopHref, toMobileHref } from "../components/mobile/mobile-routes.ts";
import { isPhoneViewport } from "../components/mobile/mobile-shell.tsx";
import { visibleSessions } from "../components/mobile/mobile-sessions.tsx";
import type { ChatListItem } from "../src/core/plugins.ts";

describe("mobile route mapping", () => {
	it("recognizes only the /m family", () => {
		assert.equal(isMobilePath("/m"), true);
		assert.equal(isMobilePath("/m/chat/abc"), true);
		assert.equal(isMobilePath("/media"), false);
		assert.equal(isMobilePath("/"), false);
		assert.equal(isMobilePath(null), false);
	});
	it("maps home and sessions into /m, keeping queries", () => {
		assert.equal(toMobileHref("/"), "/m");
		assert.equal(toMobileHref("/chat/abc"), "/m/chat/abc");
		assert.equal(toMobileHref("/chat/new?mode=practice"), "/m/chat/new?mode=practice");
		assert.equal(toMobileHref("/chat/abc?prompt=hi%20there"), "/m/chat/abc?prompt=hi%20there");
	});
	it("leaves unmapped and already-mobile routes alone", () => {
		assert.equal(toMobileHref("/plugins/x"), "/plugins/x");
		assert.equal(toMobileHref("/settings"), "/settings");
		assert.equal(toMobileHref("/m/chat/abc"), "/m/chat/abc");
	});
	it("maps back to the desktop", () => {
		assert.equal(toDesktopHref("/m"), "/");
		assert.equal(toDesktopHref("/m/graph"), "/");
		assert.equal(toDesktopHref("/m/chat/abc"), "/chat/abc");
		assert.equal(toDesktopHref("/chat/abc"), "/chat/abc");
	});
});

describe("isPhoneViewport", () => {
	it("needs both a narrow screen and a coarse pointer", () => {
		const win = (matches: boolean) => ({ matchMedia: (query: string) => ({ matches: matches && query.includes("pointer: coarse") && query.includes("max-width: 767px") }) as MediaQueryList });
		assert.equal(isPhoneViewport(win(true)), true);
		assert.equal(isPhoneViewport(win(false)), false);
	});
});

describe("visibleSessions", () => {
	const chat = (id: string, kind: "teach" | "practice", title: string, updatedAt: string): ChatListItem => ({
		id, kind, title, updatedAt, createdAt: updatedAt, messageCount: 1, phase: "teach", pendingQuestion: false, pendingProblem: false, busy: false, compacting: false,
	} as ChatListItem);
	const chats = [
		chat("a", "teach", "Bayesian updating", "2026-12-01T00:00:00Z"),
		chat("b", "practice", "Bayes drills", "2026-12-03T00:00:00Z"),
		chat("c", "teach", "Linear algebra", "2026-12-02T00:00:00Z"),
	];
	it("sorts newest first", () => {
		assert.deepEqual(visibleSessions(chats, "all", "").map(c => c.id), ["b", "c", "a"]);
	});
	it("filters by kind and case-insensitive title", () => {
		assert.deepEqual(visibleSessions(chats, "teach", "").map(c => c.id), ["c", "a"]);
		assert.deepEqual(visibleSessions(chats, "all", "BAYES").map(c => c.id), ["b", "a"]);
		assert.deepEqual(visibleSessions(chats, "practice", "linear").map(c => c.id), []);
	});
});
