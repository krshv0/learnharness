"use client";

import { useEffect, useRef, type RefObject } from "react";

/** Two-finger pinch (zoom + pan) and double-tap for the pan/zoom viewports
 *  (plan popup, diagram overlay). Touch pointers only: mouse and pen keep the
 *  existing drag/wheel behaviour. The viewports' own one-finger drag keeps
 *  panning; it should ignore pointers while `pinching()` is true. */
export interface TouchZoomHandlers {
	/** Multiply the zoom by `factor`, keeping `focus` (viewport coordinates) fixed. */
	zoom(factor: number, focus: { x: number; y: number }): void;
	/** Move the view by a screen-space delta. */
	pan(dx: number, dy: number): void;
	/** A second finger landed: cancel any one-finger drag in progress. */
	pinchStart?(): void;
	/** Fewer than two fingers remain. */
	pinchEnd?(): void;
	doubleTap?(focus: { x: number; y: number }): void;
}

const TAP_MOVE = 10;
const TAP_MS = 250;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DISTANCE = 30;

/** The pinch step between two finger positions: zoom factor and midpoint shift. Pure. */
export function pinchStep(
	before: readonly [{ x: number; y: number }, { x: number; y: number }],
	after: readonly [{ x: number; y: number }, { x: number; y: number }],
): { factor: number; mid: { x: number; y: number }; dx: number; dy: number } {
	const dist = (p: readonly [{ x: number; y: number }, { x: number; y: number }]) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
	const mid = (p: readonly [{ x: number; y: number }, { x: number; y: number }]) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
	const d0 = dist(before);
	const m0 = mid(before), m1 = mid(after);
	return { factor: d0 > 0 ? dist(after) / d0 : 1, mid: m1, dx: m1.x - m0.x, dy: m1.y - m0.y };
}

export function useTouchZoom(viewportRef: RefObject<HTMLElement | null>, handlers: TouchZoomHandlers): { pinching(): boolean } {
	const latest = useRef(handlers);
	latest.current = handlers;
	const state = useRef({ pinching: false });
	useEffect(() => {
		const el = viewportRef.current;
		if (!el) return;
		const points = new Map<number, { x: number; y: number }>();
		let tap: { id: number; x: number; y: number; t: number } | null = null;
		let lastTap: { x: number; y: number; t: number } | null = null;
		const local = (e: PointerEvent) => {
			const r = el.getBoundingClientRect();
			return { x: e.clientX - r.left, y: e.clientY - r.top };
		};
		const pair = () => [...points.values()].slice(0, 2) as [{ x: number; y: number }, { x: number; y: number }];
		const down = (e: PointerEvent) => {
			if (e.pointerType !== "touch") return;
			points.set(e.pointerId, local(e));
			if (points.size === 1) tap = { id: e.pointerId, ...local(e), t: e.timeStamp };
			if (points.size === 2) {
				tap = null;
				state.current.pinching = true;
				latest.current.pinchStart?.();
			}
		};
		const move = (e: PointerEvent) => {
			if (e.pointerType !== "touch" || !points.has(e.pointerId)) return;
			const next = local(e);
			if (tap?.id === e.pointerId && Math.hypot(next.x - tap.x, next.y - tap.y) > TAP_MOVE) tap = null;
			if (points.size < 2) { points.set(e.pointerId, next); return; }
			const before = pair();
			points.set(e.pointerId, next);
			const step = pinchStep(before, pair());
			if (step.dx || step.dy) latest.current.pan(step.dx, step.dy);
			if (Math.abs(step.factor - 1) > 1e-3) latest.current.zoom(step.factor, step.mid);
			e.preventDefault();
		};
		const up = (e: PointerEvent) => {
			if (e.pointerType !== "touch" || !points.has(e.pointerId)) return;
			const at = local(e);
			points.delete(e.pointerId);
			if (points.size < 2 && state.current.pinching) {
				state.current.pinching = false;
				latest.current.pinchEnd?.();
			}
			if (e.type === "pointerup" && tap?.id === e.pointerId && e.timeStamp - tap.t < TAP_MS) {
				if (lastTap && e.timeStamp - lastTap.t < DOUBLE_TAP_MS && Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < DOUBLE_TAP_DISTANCE) {
					latest.current.doubleTap?.(at);
					lastTap = null;
				} else {
					lastTap = { ...at, t: e.timeStamp };
				}
			}
			if (tap?.id === e.pointerId) tap = null;
		};
		el.addEventListener("pointerdown", down);
		el.addEventListener("pointermove", move, { passive: false });
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
		return () => {
			el.removeEventListener("pointerdown", down);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", up);
		};
	}, [viewportRef]);
	return { pinching: () => state.current.pinching };
}
