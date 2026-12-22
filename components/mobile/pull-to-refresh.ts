"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { animate } from "motion";
import { haptic } from "./haptics";

export type PullPhase = "idle" | "pulling" | "armed" | "refreshing";

const THRESHOLD = 72;
const MAX_PULL = 128;
const HOLD = 56;
const MIN_SPIN_MS = 650;

/** Finger travel → indicator travel: follows 1:1-ish, then resists. Pure. */
export function pullDistance(dy: number): number {
	if (dy <= 0) return 0;
	const eased = dy * 0.55;
	return eased <= THRESHOLD ? eased : Math.min(MAX_PULL, THRESHOLD + (eased - THRESHOLD) * 0.35);
}

/**
 * Pull down at the top of a scroller to refresh. The indicator element's
 * height and the spinner's turn are written directly (no re-render per
 * frame); the phase is React state for labels.
 */
export function usePullToRefresh(scrollerRef: RefObject<HTMLElement | null>, onRefresh: () => Promise<void>) {
	const indicatorRef = useRef<HTMLDivElement>(null);
	const [phase, setPhase] = useState<PullPhase>("idle");
	const refreshRef = useRef(onRefresh);
	refreshRef.current = onRefresh;

	useEffect(() => {
		const el = scrollerRef.current;
		if (!el) return;
		let startY: number | null = null;
		let pull = 0;
		let current: PullPhase = "idle";
		const set = (next: PullPhase) => { if (next !== current) { current = next; setPhase(next); } };
		const draw = (px: number) => {
			pull = px;
			const indicator = indicatorRef.current;
			if (!indicator) return;
			indicator.style.height = `${px}px`;
			indicator.style.setProperty("--pull", String(Math.min(1, px / THRESHOLD)));
		};
		const settleTo = (px: number) => animate(pull, px, { type: "spring", stiffness: 380, damping: 34, onUpdate: draw });

		const onStart = (e: TouchEvent) => {
			if (current === "refreshing" || e.touches.length !== 1 || el.scrollTop > 0) { startY = null; return; }
			startY = e.touches[0]!.clientY;
		};
		const onMove = (e: TouchEvent) => {
			if (startY === null || current === "refreshing") return;
			const dy = e.touches[0]!.clientY - startY;
			if (dy <= 0 || el.scrollTop > 0) { if (pull > 0) draw(0); set("idle"); return; }
			e.preventDefault();
			const px = pullDistance(dy);
			draw(px);
			if (px >= THRESHOLD && current !== "armed") { set("armed"); haptic("tick"); }
			else if (px < THRESHOLD && current !== "pulling") set("pulling");
		};
		const onEnd = async () => {
			if (startY === null) return;
			startY = null;
			if (current !== "armed") { set("idle"); settleTo(0); return; }
			set("refreshing");
			settleTo(HOLD);
			const started = Date.now();
			try { await refreshRef.current(); } finally {
				await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_SPIN_MS - (Date.now() - started))));
				set("idle");
				settleTo(0);
			}
		};
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchmove", onMove, { passive: false });
		el.addEventListener("touchend", onEnd);
		el.addEventListener("touchcancel", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchmove", onMove);
			el.removeEventListener("touchend", onEnd);
			el.removeEventListener("touchcancel", onEnd);
		};
	}, [scrollerRef]);

	return { indicatorRef, phase };
}
