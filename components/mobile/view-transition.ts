"use client";

/**
 * Moving between the session list and a lesson (phone only): the lesson
 * slides over the list, and slides away again. Both use the View Transitions
 * API, whose slides run off the main thread, so they stay smooth while the
 * lesson renders. Without it (or under "reduce motion") screens just change.
 *
 * The lesson's frame (header and title) is all the slide waits for. The
 * conversation mounts once the slide has begun: see lessonMayRender.
 */
const OPENED_KEY = "lh.lastOpenedSession";
const WAIT_MS = 400;

type Transition = { ready: Promise<void>; finished: Promise<void> };
type StartViewTransition = (update: () => Promise<void> | void) => Transition;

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
			else setTimeout(tick, 4);
		};
		tick();
	});
}

export function lastOpenedSession(): string | null {
	try { return sessionStorage.getItem(OPENED_KEY); } catch { return null; }
}

let begun: Promise<void> = Promise.resolve();
/** Settles once the slide that opened this lesson is moving. */
export const lessonMayRender = (): Promise<void> => begun;

function slide(direction: "open" | "back", navigate: () => void, arrived: string): void {
	const start = starter();
	if (!start) { navigate(); return; }
	const root = document.documentElement;
	root.dataset.lhViewTransition = direction;
	const transition = start(async () => { navigate(); await waitFor(arrived); });
	const settled = () => {};
	if (direction === "open") begun = transition.ready.then(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())), settled);
	// A newer transition cancels this one and has set its own direction.
	const done = () => { if (root.dataset.lhViewTransition === direction) delete root.dataset.lhViewTransition; };
	void transition.finished.then(done, done);
}

export function openSessionWithTransition(sessionId: string, navigate: () => void): void {
	try { sessionStorage.setItem(OPENED_KEY, sessionId); } catch { /* storage unavailable */ }
	slide("open", navigate, "[data-lesson-frame], [data-testid=mobile-back]");
}

export function backWithTransition(navigate: () => void): void {
	slide("back", navigate, "[data-testid=mobile-session-list]");
}
