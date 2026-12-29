"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronLeftIcon, ListIcon, SettingsIcon, WaypointsIcon } from "lucide-react";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import { InteractionLayersProvider } from "@/components/interaction-layers";
import { SettingsDialogProvider } from "@/components/settings/settings-dialog.tsx";
import { cn } from "@/lib/utils";
import { MobileConnectionBanner } from "./mobile-connection";
import { haptic } from "./haptics";
import { backWithTransition } from "./view-transition";
import { useLessonSwipes } from "./swipe-nav";
import { DESKTOP_SITE_KEY, isMobilePath, MOBILE_ROOT, MobileRouteContext, openMobileScreen, toMobileHref } from "./mobile-routes";
import { PhoneSync } from "./offline/phone-runtime";

/**
 * The /m host frame: the same providers the desktop AppShell supplies to
 * pages (route lifetime, content root, interaction layers, settings), minus
 * the desktop-only chrome — sessions sidebar, path drop zone, global
 * keyboard shortcuts and plugin widgets.
 */
export function MobileAppShell({ pathname, children }: { pathname: string; children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const [screen, setScreen] = useState<HTMLElement | null>(null);
	// The saved page is the same file for every screen, so the first render
	// shows none of them; the address decides right after.
	const opened = useSyncExternalStore(nothing, () => true, () => false);
	// Lessons: swipe from the left edge to go back (or to leave a pinned
	// side-question tab), from the right edge to open a pinned one.
	useLessonSwipes(screen, screenMotion(pathname) === "push", () => {
		backToSessions();
	});
	// Links to phone screens from shared components (graph details, notes).
	useEffect(() => {
		const onClick = (event: MouseEvent) => {
			if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
			if (!link || link.dataset.phoneLink !== undefined || link.target || link.origin !== window.location.origin || !isMobilePath(link.pathname)) return;
			event.preventDefault();
			openMobileScreen(link.pathname + link.search + link.hash);
		};
		document.addEventListener("click", onClick, true);
		return () => document.removeEventListener("click", onClick, true);
	}, []);
	// Screens scroll inside themselves. Without this, pulling down anywhere
	// else starts the browser's own pull-to-refresh over the header.
	useEffect(() => {
		const root = document.documentElement, before = root.style.overscrollBehavior;
		root.style.overscrollBehavior = "none";
		return () => { root.style.overscrollBehavior = before; };
	}, []);
	// The tab bar steps aside while typing.
	useEffect(() => {
		if (!contentRoot) return;
		const update = () => contentRoot.toggleAttribute("data-typing", !!document.activeElement?.matches("input, textarea") && contentRoot.contains(document.activeElement));
		contentRoot.addEventListener("focusin", update);
		contentRoot.addEventListener("focusout", update);
		return () => { contentRoot.removeEventListener("focusin", update); contentRoot.removeEventListener("focusout", update); };
	}, [contentRoot]);
	// A short pulse when an answer or message is sent.
	useEffect(() => {
		const onClick = (event: MouseEvent) => {
			const button = (event.target as Element | null)?.closest?.('button[type="submit"]');
			if (button && !(button as HTMLButtonElement).disabled) haptic("pulse");
		};
		document.addEventListener("click", onClick, true);
		return () => document.removeEventListener("click", onClick, true);
	}, []);
	useEffect(() => {
		// Opening /m on purpose undoes an earlier "Desktop site" choice.
		try { window.localStorage.removeItem(DESKTOP_SITE_KEY); } catch { /* storage unavailable */ }
	}, []);
	// Which screen this one replaced, settled once per change of address.
	const [route, setRoute] = useState({ pathname, betweenTabs: false });
	if (route.pathname !== pathname) setRoute({ pathname, betweenTabs: !!tabForPath(route.pathname) && !!tabForPath(pathname) });
	const betweenTabs = route.betweenTabs;
	if (!opened) return <div data-mobile-root="" className="lh-mobile min-h-dvh w-full" />;
	return (
		<MobileRouteContext.Provider value={true}>
			<HostRouteLifetimeProvider pathname={pathname}>
				<HostContentRootContext.Provider value={contentRoot}>
					<InteractionLayersProvider><SettingsDialogProvider>
						<div ref={setContentRoot} data-mobile-root="" className="lh-mobile relative isolate flex min-h-dvh w-full min-w-0 flex-col">
							{/* Tabs fade in; lessons slide (view-transition.ts). */}
							<div key={pathname} ref={setScreen} data-screen-motion={betweenTabs ? "fade" : undefined} className="lh-screen-enter flex min-h-dvh w-full min-w-0 flex-col">
								{children}
							</div>
							{/* One persistent tab bar for the list screens, so its
							    highlight can glide between tabs. */}
							{tabForPath(pathname) && <MobileTabBar active={tabForPath(pathname)!} />}
						</div>
						<MobileConnectionBanner />
						<PhoneSync />
					</SettingsDialogProvider></InteractionLayersProvider>
				</HostContentRootContext.Provider>
			</HostRouteLifetimeProvider>
		</MobileRouteContext.Provider>
	);
}

const nothing = () => () => {};

function backToSessions() {
	if (window.history.length > 1) window.history.back(); else openMobileScreen(MOBILE_ROOT);
}

/** Which entry animation a phone screen uses. */
export function screenMotion(pathname: string): "push" | "fade" {
	return pathname.startsWith(`${MOBILE_ROOT}/chat/`) ? "push" : "fade";
}

/** True for phone-sized touch screens; desktop windows (even narrow ones) are not. */
export function isPhoneViewport(win: Pick<Window, "matchMedia"> = window): boolean {
	return !!win.matchMedia?.("(max-width: 767px) and (pointer: coarse)").matches;
}

/** Sends phones from a desktop route to its /m counterpart, unless the
 *  learner chose the desktop site. Never runs inside the Electron window.
 *  A full load, so the phone's own copy of the data is set up first. */
export function PhoneRedirect({ pathname }: { pathname: string }) {
	useEffect(() => {
		if (window.lh) return;
		let optedOut = false;
		try { optedOut = window.localStorage.getItem(DESKTOP_SITE_KEY) === "1"; } catch { /* storage unavailable */ }
		if (optedOut || !isPhoneViewport()) return;
		const target = toMobileHref(`${pathname}${window.location.search}`);
		if (target !== `${pathname}${window.location.search}`) window.location.replace(target);
	}, [pathname]);
	return null;
}

/** Leaves /m for the desktop layout and remembers the choice on this device. */
export function useOpenDesktopSite(): (href: string) => void {
	return (href: string) => {
		try { window.localStorage.setItem(DESKTOP_SITE_KEY, "1"); } catch { /* storage unavailable */ }
		window.location.assign(href);
	};
}

/** The lesson header's leading control on phones: back to the sessions list. */
export function MobileBackButton() {
	return (
		<button
			type="button"
			aria-label="Back to sessions"
			data-testid="mobile-back"
			onClick={() => {
				haptic("tick");
				backWithTransition(backToSessions);
			}}
			className="lh-no-drag -ml-1 flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground active:bg-accent"
		>
			<ChevronLeftIcon className="size-5" />
		</button>
	);
}

const TABS = [
	{ href: MOBILE_ROOT, label: "Sessions", icon: ListIcon },
	{ href: `${MOBILE_ROOT}/graph`, label: "Graph", icon: WaypointsIcon },
	{ href: `${MOBILE_ROOT}/settings`, label: "Settings", icon: SettingsIcon },
] as const;
export type MobileTab = (typeof TABS)[number]["label"];

/** The list screen a path belongs to; lessons have no tab bar. */
export function tabForPath(pathname: string): MobileTab | null {
	if (pathname === MOBILE_ROOT) return "Sessions";
	if (pathname === `${MOBILE_ROOT}/graph`) return "Graph";
	if (pathname === `${MOBILE_ROOT}/settings`) return "Settings";
	return null;
}

/** Bottom navigation for the list screens; lessons hide it and use the back
 *  button. A highlight pill springs to the chosen tab. */
export function MobileTabBar({ active }: { active: MobileTab }) {
	// The highlight moves on touch, before the next screen starts loading,
	// so the slide never competes with that work (like the filter slider).
	// A tap made on another screen is ignored once that screen changes.
	const [pending, setPending] = useState<{ label: MobileTab; from: MobileTab } | null>(null);
	const shown = pending && pending.from === active ? pending.label : active;
	const select = (label: MobileTab) => {
		if (label === shown) return;
		haptic("tick");
		setPending({ label, from: active });
	};
	const index = TABS.findIndex((tab) => tab.label === shown);
	return (
		<nav aria-label="Main" data-testid="mobile-tab-bar" className="lh-mobile-tabbar fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-background">
			<span aria-hidden="true" className="lh-tab-pill" style={{ transform: `translate3d(${index * 100}%, 0, 0)` }} />
			{TABS.map(({ href, label, icon: Icon }) => (
				<a
					key={href}
					href={href}
					aria-current={active === label ? "page" : undefined}
					data-selected={shown === label ? "" : undefined}
					onPointerDown={() => select(label)}
					onClick={() => select(label)}
					className={cn(
						"lh-tab flex flex-1 flex-col items-center justify-center gap-1.5 font-ui text-[11px] leading-none uppercase tracking-wide transition-colors duration-200",
						shown === label ? "text-foreground" : "text-muted-foreground",
					)}
				>
					<Icon className="lh-tab-icon size-5" aria-hidden="true" />
					{label}
				</a>
			))}
		</nav>
	);
}

/** A list screen: a simple title header and a scrolling body, above the
 *  shell's tab bar. */
export function MobileScreen({ title, status, actions, children, bodyClassName, bodyRef }: {
	title: string;
	status?: React.ReactNode;
	actions?: React.ReactNode;
	children: React.ReactNode;
	bodyClassName?: string;
	bodyRef?: React.Ref<HTMLDivElement>;
}) {
	return (
		<div className="lh-tab-screen flex min-h-0 flex-col">
			<header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
				<h1 className="font-title text-2xl tracking-tight">{title}</h1>
				{status}
				<div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>
			</header>
			<div ref={bodyRef} className={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain", bodyClassName)}>{children}</div>
		</div>
	);
}
