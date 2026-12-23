"use client";

import { phoneData } from "./offline/phone-runtime";

/** The session being opened, read ahead while the finger is still down. */
let warm: { id: string; title: string; copy: Promise<Record<string, unknown> | undefined>; at: number } | undefined;
const WARM_MS = 5000;

export function warmSession(id: string, title: string): void {
	if (warm?.id === id && Date.now() - warm.at < WARM_MS) return;
	warm = { id, title, at: Date.now(), copy: phoneData()?.savedChat(id) ?? Promise.resolve(undefined) };
}
export const warmTitle = (id: string): string | undefined => warm?.id === id ? warm.title : undefined;
/** Used once: a later visit must see later changes. */
export function takeSession(id: string): Promise<Record<string, unknown> | undefined> {
	const hit = warm?.id === id && Date.now() - warm.at < WARM_MS ? warm.copy : undefined;
	if (hit && warm) warm = { ...warm, at: 0 };
	return hit ?? phoneData()?.savedChat(id) ?? Promise.resolve(undefined);
}
