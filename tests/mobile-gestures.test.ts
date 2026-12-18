import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rubberBand, settleSheet, sheetMetrics } from "../components/mobile/bottom-sheet.ts";
import { pullDistance } from "../components/mobile/pull-to-refresh.ts";
import { commitSwipe } from "../components/mobile/swipe-nav.ts";
import { tabForPath } from "../components/mobile/mobile-shell.tsx";

describe("bottom sheet", () => {
	const m = sheetMetrics(844);
	it("rests at about half and near full height", () => {
		assert.deepEqual(m, { half: 439, full: 832 });
		assert.equal(sheetMetrics(400).half, 280, "half never gets too short");
	});
	it("settles by position when released slowly", () => {
		assert.equal(settleSheet(700, 0, m, "half"), "full");
		assert.equal(settleSheet(480, 0, m, "full"), "half");
		assert.equal(settleSheet(200, 0, m, "half"), "closed");
	});
	it("flicks count: down steps one detent, up goes full", () => {
		assert.equal(settleSheet(800, 1.2, m, "full"), "half");
		assert.equal(settleSheet(430, 1.2, m, "half"), "closed");
		assert.equal(settleSheet(460, -1.2, m, "half"), "full");
	});
	it("resists past full", () => {
		assert.equal(rubberBand(800, 832), 800);
		assert.ok(rubberBand(932, 832) < 860);
	});
});

describe("pull to refresh", () => {
	it("follows the finger, then resists and caps", () => {
		assert.equal(pullDistance(-5), 0);
		assert.ok(Math.abs(pullDistance(100) - 55) < 1e-9);
		assert.ok(pullDistance(300) < 128 && pullDistance(300) > 72);
		assert.equal(pullDistance(5000), 128);
	});
});

describe("swipe back", () => {
	it("commits past a third of the width, or on a flick", () => {
		assert.equal(commitSwipe(140, 0, 390), true);
		assert.equal(commitSwipe(100, 0, 390), false);
		assert.equal(commitSwipe(60, 0.9, 390), true);
		assert.equal(commitSwipe(200, -0.6, 390), false, "a flick back cancels");
	});
});

describe("tab bar", () => {
	it("belongs to the list screens only", () => {
		assert.equal(tabForPath("/m"), "Sessions");
		assert.equal(tabForPath("/m/graph"), "Graph");
		assert.equal(tabForPath("/m/settings"), "Settings");
		assert.equal(tabForPath("/m/chat/abc"), null);
	});
});
