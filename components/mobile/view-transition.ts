"use client";

/**
 * Experimental (phone only): the session title flows from the list row into
 * the lesson header, and back, with the View Transitions API. Chrome on
 * Android supports it; elsewhere, and under "reduce motion", navigation
 * happens without it and the screens' own entry animations play.
 */
export const TITLE_TRANSITION_NAME = "lh-session-title";
const OPENED_KEY = "lh.lastOpenedSession";
const WAIT_MS = 700;

type StartViewTransition = (update: () => Promise<void> | void) => { finished: Promise<void> };

function starter(): StartViewTransition | null {
	if (typeof document === "undefined") return null;
	const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition;
	if (typeof start !== "function") return null;
	if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return null;
	return start.bind(document);
}

/** Resolves when `selector` exists (the new screen rendered), or after a cap. */
function waitFor(selector: string): Promise<void> {
	return new Promise((resolve) => {
		const begun = performance.now();
		const tick = () => {
			if (document.querySelector(selector) || performance.now() - begun > WAIT_MS) resolve();
			// Not requestAnimationFrame: rendering is paused while a view
			// transition waits for its DOM update.
			else setTimeout(tick, 16);
		};
		tick();
	});
}

function rememberOpened(sessionId: string) {
	try { sessionStorage.setItem(OPENED_KEY, sessionId); } catch { /* storage unavailable */ }
}

export function lastOpenedSession(): string | null {
	try { return sessionStorage.getItem(OPENED_KEY); } catch { return null; }
}

/** Open a session from the list, morphing its row title into the header. */
export function openSessionWithTransition(titleEl: HTMLElement | null, sessionId: string, navigate: () => void): void {
	rememberOpened(sessionId);
	const start = starter();
	if (!start || !titleEl) { navigate(); return; }
	// One element per name: drop the name from any row that kept it.
	document.querySelectorAll<HTMLElement>("[data-session-row-title]").forEach((row) => { row.style.viewTransitionName = ""; });
	titleEl.style.viewTransitionName = TITLE_TRANSITION_NAME;
	document.documentElement.dataset.lhViewTransition = "open";
	const transition = start(async () => {
		titleEl.style.viewTransitionName = "";
		navigate();
		await waitFor("[data-plugin-chrome-title]");
	});
	void transition.finished.finally(() => { delete document.documentElement.dataset.lhViewTransition; });
}

/** Back to the list, morphing the header title into the session's row. */
export function backWithTransition(navigate: () => void): void {
	const start = starter();
	const id = lastOpenedSession();
	if (!start || !id || !document.querySelector("[data-plugin-chrome-title]")) { navigate(); return; }
	document.documentElement.dataset.lhViewTransition = "back";
	const selector = `[data-session-row-title="${CSS.escape(id)}"]`;
	const transition = start(async () => {
		navigate();
		await waitFor(selector);
		// The row the lesson came from receives the header's title.
		const row = document.querySelector<HTMLElement>(selector);
		if (row) row.style.viewTransitionName = TITLE_TRANSITION_NAME;
	});
	void transition.finished.finally(() => {
		const row = document.querySelector<HTMLElement>(selector);
		if (row) row.style.viewTransitionName = "";
	});
	void transition.finished.finally(() => { delete document.documentElement.dataset.lhViewTransition; });
}
