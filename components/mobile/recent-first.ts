"use client";

import { startTransition, useEffect, useState } from "react";

/** Enough text to fill about two phone screens. */
const FIRST_CHARS = 4000;
const FIRST_ROWS = 3;
const MORE_ROWS = 4;

interface Row { message: { parts: readonly { text?: unknown }[] } }

/** How many of the newest rows fill the first view. */
export function firstRows(rows: readonly Row[]): number {
	let chars = 0, count = 0;
	for (let i = rows.length - 1; i >= 0; i--) {
		count++;
		for (const part of rows[i]!.message.parts) if (typeof part.text === "string") chars += part.text.length;
		if (count >= FIRST_ROWS && chars >= FIRST_CHARS) break;
	}
	return count;
}

/** Phones: a lesson opens at its end, so its newest rows render first and
 *  the older ones follow above, a few at a time, giving way to touches. The
 *  browser keeps the reading position as they are added. A link to a passage
 *  needs its row at once, so it gets everything. */
export function useRecentFirst<T extends Row>(rows: readonly T[], enabled: boolean): readonly T[] {
	// Counted from the start: rows that arrive later are always shown.
	const [hidden, setHidden] = useState(() => enabled && !window.location.hash ? rows.length - firstRows(rows) : 0);
	useEffect(() => {
		if (hidden <= 0) return;
		const more = () => startTransition(() => setHidden((current) => Math.max(0, current - MORE_ROWS)));
		const onHash = () => setHidden(0);
		window.addEventListener("hashchange", onHash);
		const idle = window.requestIdleCallback ? window.requestIdleCallback(more, { timeout: 600 }) : window.setTimeout(more, 60);
		return () => { window.removeEventListener("hashchange", onHash); if (window.cancelIdleCallback) window.cancelIdleCallback(idle); else clearTimeout(idle); };
	}, [hidden]);
	return hidden > 0 ? rows.slice(hidden) : rows;
}
