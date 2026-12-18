"use client";

import { useEffect, useRef } from "react";
import { animate } from "motion";
import { haptic } from "./haptics";

/**
 * Lesson-screen swipes (phone only):
 * - from the left edge to the right: back to Sessions, the screen (or the
 *   pinned side-question tab, when it is showing) follows the finger;
 * - from the right edge to the left, with a pinned side question hidden:
 *   open it.
 * Android's own back gesture may claim the outermost edge pixels; the
 * catch zone is wide enough to start just inside it.
 */
const EDGE = 56;
const LOCK = 10;
const COMMIT_FRACTION = 0.33;
const FLICK = 0.5; // px/ms

type Axis = "undecided" | "horizontal" | "vertical";

/** Should a released horizontal drag commit? Pure. */
export function commitSwipe(dx: number, velocity: number, width: number): boolean {
	if (velocity > FLICK && dx > 24) return true;
	if (velocity < -FLICK / 2) return false;
	return dx > width * COMMIT_FRACTION;
}

/** Inside something that scrolls sideways (tables, code, math)? */
function inHorizontalScroller(target: EventTarget | null, root: Element): boolean {
	for (let el = target as Element | null; el && el !== root; el = el.parentElement) {
		if (el.scrollWidth > el.clientWidth + 2) {
			const overflow = getComputedStyle(el).overflowX;
			if (overflow === "auto" || overflow === "scroll") return true;
		}
	}
	return false;
}

export function useLessonSwipes(screen: HTMLElement | null, enabled: boolean, onBack: () => void) {
	const backRef = useRef(onBack);
	backRef.current = onBack;
	useEffect(() => {
		if (!enabled || !screen) return;
		let gesture: { x0: number; y0: number; t: number; x: number; v: number; axis: Axis; from: "left" | "right"; target: HTMLElement } | null = null;

		const visiblePanel = () => document.querySelector<HTMLElement>("[data-right-panel]:not([hidden])");
		const shade = (el: HTMLElement, dx: number) => {
			el.style.transform = dx ? `translateX(${dx}px)` : "";
			el.style.boxShadow = dx ? "-18px 0 36px -18px rgb(0 0 0 / 0.55)" : "";
		};

		const onStart = (e: TouchEvent) => {
			if (e.touches.length !== 1) { gesture = null; return; }
			const touch = e.touches[0]!;
			const width = window.innerWidth;
			const from = touch.clientX <= EDGE ? "left" : touch.clientX >= width - EDGE ? "right" : null;
			if (!from || inHorizontalScroller(e.target, screen)) { gesture = null; return; }
			if (from === "right" && !document.querySelector("[data-right-panel-reveal]:not([hidden])")) { gesture = null; return; }
			const panel = visiblePanel();
			gesture = { x0: touch.clientX, y0: touch.clientY, t: e.timeStamp, x: touch.clientX, v: 0, axis: "undecided", from, target: from === "left" && panel ? panel : screen };
		};
		const onMove = (e: TouchEvent) => {
			if (!gesture) return;
			const touch = e.touches[0]!;
			const dx = touch.clientX - gesture.x0, dy = touch.clientY - gesture.y0;
			if (gesture.axis === "undecided") {
				if (Math.hypot(dx, dy) < LOCK) return;
				gesture.axis = Math.abs(dx) > Math.abs(dy) * 1.2 && (gesture.from === "left" ? dx > 0 : dx < 0) ? "horizontal" : "vertical";
				if (gesture.axis === "vertical") { gesture = null; return; }
			}
			e.preventDefault();
			const dt = Math.max(1, e.timeStamp - gesture.t);
			gesture.v = 0.8 * ((touch.clientX - gesture.x) / dt) + 0.2 * gesture.v;
			gesture.x = touch.clientX; gesture.t = e.timeStamp;
			if (gesture.from === "left") shade(gesture.target, Math.max(0, dx));
		};
		const onEnd = () => {
			const g = gesture;
			gesture = null;
			if (!g || g.axis !== "horizontal") return;
			const dx = g.x - g.x0;
			const width = window.innerWidth;
			if (g.from === "right") {
				if (commitSwipe(-dx, -g.v, width)) {
					haptic("tick");
					document.querySelector<HTMLElement>("[data-right-panel-reveal]:not([hidden])")?.click();
				}
				return;
			}
			const target = g.target;
			const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
			if (commitSwipe(dx, g.v, width)) {
				haptic("tick");
				const done = () => {
					if (target === screen) { backRef.current(); return; }
					// The pinned tab slides away to reveal the lesson.
					shade(target, 0);
					target.querySelector<HTMLElement>('[aria-label="Back to the lesson"]')?.click();
				};
				if (reduce) { done(); return; }
				animate(Math.max(0, dx), width, { type: "spring", stiffness: 420, damping: 42, velocity: g.v * 1000, onUpdate: (x) => shade(target, x), onComplete: done });
			} else if (reduce) {
				shade(target, 0);
			} else {
				animate(Math.max(0, dx), 0, { type: "spring", stiffness: 520, damping: 40, onUpdate: (x) => shade(target, x) });
			}
		};
		screen.addEventListener("touchstart", onStart, { passive: true });
		screen.addEventListener("touchmove", onMove, { passive: false });
		screen.addEventListener("touchend", onEnd);
		screen.addEventListener("touchcancel", onEnd);
		return () => {
			screen.removeEventListener("touchstart", onStart);
			screen.removeEventListener("touchmove", onMove);
			screen.removeEventListener("touchend", onEnd);
			screen.removeEventListener("touchcancel", onEnd);
		};
	}, [screen, enabled]);
}
