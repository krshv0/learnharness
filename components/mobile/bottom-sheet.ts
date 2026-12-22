"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { animate, type AnimationPlaybackControls } from "motion";
import { haptic } from "./haptics";

/**
 * Phone bottom sheets (side questions, graph node details): two resting
 * heights, "half" and "full", dragged by the handle/header, or by the
 * content when it is scrolled to the top. Flicks count, overscroll past
 * full rubber-bands, a backdrop dims with the sheet's height, and closing
 * animates out before the owner's onClose runs.
 *
 * The sheet's height lives in the CSS variable --sheet-h (px) on the sheet
 * element, so its layout stays bottom-anchored and its own content (header,
 * scroller, composer) keeps working at any height.
 */
export type SheetDetent = "half" | "full";

export interface SheetMetrics { half: number; full: number }

const SPRING = { type: "spring", stiffness: 420, damping: 40, mass: 0.9 } as const;
const FLICK = 0.45; // px/ms
const DRAG_START = 6;

/** Resting heights for a viewport (keyboard-resized on /m). Pure. */
export function sheetMetrics(viewportHeight: number, topInset = 12): SheetMetrics {
	const full = Math.max(200, viewportHeight - topInset);
	const half = Math.min(full, Math.max(280, Math.round(viewportHeight * 0.52)));
	return { half, full };
}

/** Where a released drag settles: a detent, or closed. Velocity is px/ms,
 *  positive downward (the sheet getting shorter). Pure. */
export function settleSheet(height: number, velocity: number, metrics: SheetMetrics, from: SheetDetent): SheetDetent | "closed" {
	if (velocity > FLICK) return from === "full" && height > metrics.half * 0.75 ? "half" : "closed";
	if (velocity < -FLICK) return "full";
	if (height < metrics.half * 0.62) return "closed";
	return Math.abs(height - metrics.full) < Math.abs(height - metrics.half) ? "full" : "half";
}

/** Past the top: resist, like native sheets. Pure. */
export function rubberBand(height: number, full: number): number {
	return height <= full ? height : full + (height - full) * 0.22;
}

export interface BottomSheetOptions {
	enabled: boolean;
	sheetRef: React.RefObject<HTMLElement | null>;
	backdropRef?: React.RefObject<HTMLElement | null>;
	/** Elements that always drag the sheet (handle, header). */
	handleSelector?: string;
	/** The scrolling content: pulling down at its top drags the sheet. */
	scrollSelector?: string;
	initial?: SheetDetent;
	/** Space kept free under the sheet (a tab bar), in px. */
	bottomInset?: number;
	onClosed: () => void;
}

export function useBottomSheet({ enabled, sheetRef, backdropRef, handleSelector = "[data-sheet-drag]", scrollSelector, initial = "half", bottomInset = 0, onClosed }: BottomSheetOptions) {
	const metrics = useCallback(() => sheetMetrics(window.innerHeight - bottomInset), [bottomInset]);
	const detent = useRef<SheetDetent>(initial);
	const height = useRef(0);
	const running = useRef<AnimationPlaybackControls | null>(null);
	const closing = useRef(false);
	const closedRef = useRef(onClosed);
	closedRef.current = onClosed;

	const apply = useCallback((h: number) => {
		height.current = h;
		const sheet = sheetRef.current;
		if (sheet) sheet.style.setProperty("--sheet-h", `${Math.max(0, h)}px`);
		const backdrop = backdropRef?.current;
		if (backdrop) {
			const { full } = metrics();
			backdrop.style.opacity = String(Math.pow(Math.min(1, Math.max(0, h / full)), 0.8) * 0.6);
		}
	}, [sheetRef, backdropRef, metrics]);

	const animateTo = useCallback((target: number, velocity = 0, done?: () => void) => {
		running.current?.stop();
		const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		if (reduce) { apply(target); done?.(); return; }
		running.current = animate(height.current, target, {
			...SPRING,
			velocity: -velocity * 1000,
			onUpdate: apply,
			onComplete: done,
		});
	}, [apply]);

	const settle = useCallback((to: SheetDetent | "closed", velocity = 0) => {
		const resting = metrics();
		if (to === "closed") {
			if (closing.current) return;
			closing.current = true;
			animateTo(0, velocity, () => closedRef.current());
			return;
		}
		if (to !== detent.current) haptic("tick");
		detent.current = to;
		animateTo(resting[to], velocity);
	}, [animateTo, metrics]);

	/** Animate out, then let the owner close. */
	const close = useCallback(() => { if (enabled) settle("closed"); else closedRef.current(); }, [enabled, settle]);
	const expand = useCallback(() => settle("full"), [settle]);

	// Open: rise from nothing to the initial detent.
	useLayoutEffect(() => {
		if (!enabled) return;
		closing.current = false;
		apply(0);
		detent.current = initial;
		animateTo(metrics()[initial]);
		return () => running.current?.stop();
	}, [enabled, initial, apply, animateTo, metrics]);

	// Keyboard or rotation: keep the sheet at its detent for the new viewport.
	useEffect(() => {
		if (!enabled) return;
		const onResize = () => { if (!closing.current) apply(metrics()[detent.current]); };
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, [enabled, apply, metrics]);

	// Gestures.
	useEffect(() => {
		const sheet = sheetRef.current;
		if (!enabled || !sheet) return;
		let drag: { startY: number; startH: number; lastY: number; lastT: number; v: number; active: boolean; fromContent: boolean } | null = null;
		const begin = (y: number, t: number, fromContent: boolean) => {
			running.current?.stop();
			drag = { startY: y, startH: height.current, lastY: y, lastT: t, v: 0, active: !fromContent, fromContent };
		};
		const moveTo = (y: number, t: number) => {
			if (!drag) return false;
			const dy = y - drag.startY;
			if (!drag.active) {
				if (Math.abs(dy) < DRAG_START) return false;
				drag.active = true;
				drag.startY = y; // no jump when the content hands over
			}
			const dt = Math.max(1, t - drag.lastT);
			drag.v = 0.8 * ((y - drag.lastY) / dt) + 0.2 * drag.v;
			drag.lastY = y; drag.lastT = t;
			apply(Math.max(0, rubberBand(drag.startH - (y - drag.startY), metrics().full)));
			return true;
		};
		const end = () => {
			if (!drag) return;
			const { active, v } = drag;
			drag = null;
			if (!active) return;
			settle(settleSheet(height.current, v, metrics(), detent.current), v);
		};

		// Handle and header: pointer events, the browser never scrolls them.
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Element;
			if (e.button !== 0 || !target.closest(handleSelector) || target.closest("button, a, input, textarea")) return;
			(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
			begin(e.clientY, e.timeStamp, false);
		};
		const onPointerMove = (e: PointerEvent) => { if (drag && !drag.fromContent) moveTo(e.clientY, e.timeStamp); };
		const onPointerUp = () => { if (drag && !drag.fromContent) end(); };

		// Content: pull down while scrolled to the top drags the sheet; touch
		// events so the pull can be claimed with preventDefault.
		const scroller = () => (scrollSelector ? sheet.querySelector<HTMLElement>(scrollSelector) : null);
		const onTouchStart = (e: TouchEvent) => {
			const area = scroller();
			if (!area || !area.contains(e.target as Node) || e.touches.length !== 1) return;
			begin(e.touches[0]!.clientY, e.timeStamp, true);
		};
		const onTouchMove = (e: TouchEvent) => {
			if (!drag?.fromContent) return;
			const area = scroller();
			const y = e.touches[0]!.clientY;
			if (!drag.active && (y <= drag.startY || (area?.scrollTop ?? 0) > 0)) {
				// Scrolling the content (or pushing up): not ours.
				if (Math.abs(y - drag.startY) > DRAG_START) drag = null;
				return;
			}
			if (moveTo(y, e.timeStamp)) e.preventDefault();
		};
		const onTouchEnd = () => { if (drag?.fromContent) end(); };

		sheet.addEventListener("pointerdown", onPointerDown);
		sheet.addEventListener("pointermove", onPointerMove);
		sheet.addEventListener("pointerup", onPointerUp);
		sheet.addEventListener("pointercancel", onPointerUp);
		sheet.addEventListener("touchstart", onTouchStart, { passive: true });
		sheet.addEventListener("touchmove", onTouchMove, { passive: false });
		sheet.addEventListener("touchend", onTouchEnd);
		sheet.addEventListener("touchcancel", onTouchEnd);
		return () => {
			sheet.removeEventListener("pointerdown", onPointerDown);
			sheet.removeEventListener("pointermove", onPointerMove);
			sheet.removeEventListener("pointerup", onPointerUp);
			sheet.removeEventListener("pointercancel", onPointerUp);
			sheet.removeEventListener("touchstart", onTouchStart);
			sheet.removeEventListener("touchmove", onTouchMove);
			sheet.removeEventListener("touchend", onTouchEnd);
			sheet.removeEventListener("touchcancel", onTouchEnd);
		};
	}, [enabled, sheetRef, handleSelector, scrollSelector, apply, settle, metrics]);

	return { close, expand };
}
