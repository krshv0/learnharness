import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pinchStep } from "../components/touch-zoom.ts";
import { screenMotion } from "../components/mobile/mobile-shell.tsx";

describe("pinchStep", () => {
	it("spreading fingers zooms in around their midpoint", () => {
		const step = pinchStep([{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 50, y: 100 }, { x: 250, y: 100 }]);
		assert.equal(step.factor, 2);
		assert.deepEqual(step.mid, { x: 150, y: 100 });
		assert.deepEqual({ dx: step.dx, dy: step.dy }, { dx: 0, dy: 0 });
	});
	it("moving both fingers together pans without zooming", () => {
		const step = pinchStep([{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 110, y: 130 }, { x: 210, y: 130 }]);
		assert.equal(step.factor, 1);
		assert.deepEqual({ dx: step.dx, dy: step.dy }, { dx: 10, dy: 30 });
	});
	it("a degenerate start never divides by zero", () => {
		assert.equal(pinchStep([{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 0, y: 0 }, { x: 10, y: 10 }]).factor, 1);
	});
});

describe("screenMotion", () => {
	it("lessons push in; tab screens fade", () => {
		assert.equal(screenMotion("/m/chat/abc"), "push");
		assert.equal(screenMotion("/m/chat/new"), "push");
		assert.equal(screenMotion("/m"), "fade");
		assert.equal(screenMotion("/m/graph"), "fade");
	});
});
