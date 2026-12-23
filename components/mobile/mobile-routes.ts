"use client";

import { createContext, useCallback, useContext } from "react";
import { useRouter } from "next/navigation";

/**
 * The phone route family (/m). Mobile pages are served by the same server
 * and read the same records as the desktop routes; only the chrome differs.
 * Shared components that navigate (chat, new session, activity links) map
 * their desktop hrefs through useAppHref so a phone stays inside /m.
 */
export const MOBILE_ROOT = "/m";

/** The /m tab bar's height (min-h-14), for sheets that rest above it. */
export const MOBILE_TAB_BAR_PX = 56;

/** localStorage key: the learner chose the desktop site on a phone. */
export const DESKTOP_SITE_KEY = "lh.desktopSite";

export function isMobilePath(pathname: string | null | undefined): boolean {
	return pathname === MOBILE_ROOT || !!pathname?.startsWith(`${MOBILE_ROOT}/`);
}

/** Desktop href → its /m counterpart. Unmapped routes are returned as-is. */
export function toMobileHref(href: string): string {
	if (isMobilePath(href.split(/[?#]/)[0])) return href;
	if (href === "/" || href.startsWith("/?") || href.startsWith("/#")) return `${MOBILE_ROOT}${href.slice(1)}`;
	if (href === "/chat" || href.startsWith("/chat/") || href.startsWith("/chat?")) return `${MOBILE_ROOT}${href}`;
	return href;
}

/** /m href → its desktop counterpart (graph and settings live on home). */
export function toDesktopHref(href: string): string {
	if (!isMobilePath(href.split(/[?#]/)[0])) return href;
	const rest = href.slice(MOBILE_ROOT.length);
	if (rest.startsWith("/chat")) return rest;
	return "/";
}

export const MobileRouteContext = createContext(false);

export function useIsMobileRoute(): boolean {
	return useContext(MobileRouteContext);
}

/** Maps app-internal hrefs into the current route family. */
export function useAppHref(): (href: string) => string {
	const mobile = useContext(MobileRouteContext);
	return useCallback((href: string) => (mobile ? toMobileHref(href) : href), [mobile]);
}

/** Phone screens all live in one page (app/m/[[...screen]]), so changing
 *  screens only changes the address: nothing is requested. */
export function openMobileScreen(href: string, replace = false): void {
	if (replace) window.history.replaceState(null, "", href);
	else window.history.pushState(null, "", href);
}

/** router.push, staying on the phone when the target is a phone screen.
 *  `replacePhoneScreen`: the phone's back button skips the current screen. */
export function useAppNavigate(): (href: string, replacePhoneScreen?: boolean) => void {
	const mobile = useContext(MobileRouteContext);
	const router = useRouter();
	return useCallback((href: string, replacePhoneScreen = false) => {
		const target = mobile ? toMobileHref(href) : href;
		if (mobile && isMobilePath(target.split(/[?#]/)[0])) openMobileScreen(target, replacePhoneScreen);
		else router.push(target);
	}, [mobile, router]);
}
