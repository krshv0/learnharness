"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeftIcon, ListIcon, SettingsIcon, WaypointsIcon } from "lucide-react";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import { InteractionLayersProvider } from "@/components/interaction-layers";
import { SettingsDialogProvider } from "@/components/settings/settings-dialog.tsx";
import { cn } from "@/lib/utils";
import { MobileConnectionBanner } from "./mobile-connection";
import { haptic } from "./haptics";
import { backWithTransition } from "./view-transition";
import { useLessonSwipes } from "./swipe-nav";
import { DESKTOP_SITE_KEY, MOBILE_ROOT, MobileRouteContext, toMobileHref } from "./mobile-routes";

/**
 * The /m host frame: the same providers the desktop AppShell supplies to
 * pages (route lifetime, content root, interaction layers, settings), minus
 * the desktop-only chrome — sessions sidebar, path drop zone, global
 * keyboard shortcuts and plugin widgets.
 */
export function MobileAppShell({ pathname, children }: { pathname: string; children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const [screen, setScreen] = useState<HTMLElement | null>(null);
	const router = useRouter();
	// Lessons: swipe from the left edge to go back (or to leave a pinned
	// side-question tab), from the right edge to open a pinned one.
	useLessonSwipes(screen, screenMotion(pathname) === "push", () => {
		if (window.history.length > 1) router.back(); else router.push(MOBILE_ROOT);
	});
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
	return (
		<MobileRouteContext.Provider value={true}>
			<HostRouteLifetimeProvider pathname={pathname}>
				<HostContentRootContext.Provider value={contentRoot}>
					<InteractionLayersProvider><SettingsDialogProvider>
						<div ref={setContentRoot} data-mobile-root="" className="lh-mobile relative isolate flex min-h-dvh w-full min-w-0 flex-col">
							{/* Entry motion per screen: lessons slide in, tab screens crossfade. */}
							<div key={pathname} ref={setScreen} data-screen-motion={screenMotion(pathname)} className="lh-screen-enter flex min-h-dvh w-full min-w-0 flex-col">
								{children}
							</div>
							{/* One persistent tab bar for the list screens, so its
							    highlight can glide between tabs. */}
							{tabForPath(pathname) && <MobileTabBar active={tabForPath(pathname)!} />}
						</div>
						<MobileConnectionBanner />
					</SettingsDialogProvider></InteractionLayersProvider>
				</HostContentRootContext.Provider>
			</HostRouteLifetimeProvider>
		</MobileRouteContext.Provider>
	);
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
 *  learner chose the desktop site. Never runs inside the Electron window. */
export function PhoneRedirect({ pathname }: { pathname: string }) {
	const router = useRouter();
	useEffect(() => {
		if (window.lh) return;
		let optedOut = false;
		try { optedOut = window.localStorage.getItem(DESKTOP_SITE_KEY) === "1"; } catch { /* storage unavailable */ }
		if (optedOut || !isPhoneViewport()) return;
		const target = toMobileHref(`${pathname}${window.location.search}`);
		if (target !== `${pathname}${window.location.search}`) router.replace(target);
	}, [pathname, router]);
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
	const router = useRouter();
	return (
		<button
			type="button"
			aria-label="Back to sessions"
			data-testid="mobile-back"
			onClick={() => {
				haptic("tick");
				backWithTransition(() => { if (window.history.length > 1) router.back(); else router.push(MOBILE_ROOT); });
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
				<Link
					key={href}
					href={href}
					aria-current={active === label ? "page" : undefined}
					data-selected={shown === label ? "" : undefined}
					onPointerDown={() => select(label)}
					onClick={() => select(label)}
					className={cn(
						"lh-tab flex min-h-14 flex-1 flex-col items-center justify-center gap-1 font-ui text-[11px] uppercase tracking-wide transition-colors duration-200",
						shown === label ? "text-foreground" : "text-muted-foreground",
					)}
				>
					<Icon className="lh-tab-icon size-5" aria-hidden="true" />
					{label}
				</Link>
			))}
		</nav>
	);
}

/** A list screen: a simple title header and a scrolling body, above the
 *  shell's tab bar. */
export function MobileScreen({ title, actions, children, bodyClassName, bodyRef }: {
	title: string;
	actions?: React.ReactNode;
	children: React.ReactNode;
	bodyClassName?: string;
	bodyRef?: React.Ref<HTMLDivElement>;
}) {
	return (
		<div className="lh-tab-screen flex min-h-0 flex-col">
			<header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
				<h1 className="font-title text-2xl tracking-tight">{title}</h1>
				<div className="ml-auto flex items-center gap-1">{actions}</div>
			</header>
			<div ref={bodyRef} className={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain", bodyClassName)}>{children}</div>
		</div>
	);
}
