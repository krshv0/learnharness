/** Short vibrations on Android phones (no-op elsewhere, and under
 *  "reduce motion"). Kept tiny: a tick for a detent or a selection, a
 *  pulse for a committed action. */
const PATTERNS = { tick: 6, pulse: 14, success: [10, 40, 14] } as const;

export function haptic(kind: keyof typeof PATTERNS = "tick"): void {
	if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
	if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
	try { navigator.vibrate(PATTERNS[kind] as number | number[]); } catch { /* blocked before a user gesture */ }
}
