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
import { DESKTOP_SITE_KEY, MOBILE_ROOT, MobileRouteContext, toMobileHref } from "./mobile-routes";

/**
 * The /m host frame: the same providers the desktop AppShell supplies to
 * pages (route lifetime, content root, interaction layers, settings), minus
 * the desktop-only chrome — sessions sidebar, path drop zone, global
 * keyboard shortcuts and plugin widgets.
 */
export function MobileAppShell({ pathname, children }: { pathname: string; children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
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
							<div key={pathname} data-screen-motion={screenMotion(pathname)} className="lh-screen-enter flex min-h-dvh w-full min-w-0 flex-col">
								{children}
							</div>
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
			onClick={() => (window.history.length > 1 ? router.back() : router.push(MOBILE_ROOT))}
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

/** Bottom navigation for the list screens; lessons hide it and use the back button. */
export function MobileTabBar({ active }: { active: (typeof TABS)[number]["label"] }) {
	return (
		<nav aria-label="Main" data-testid="mobile-tab-bar" className="lh-mobile-tabbar sticky bottom-0 z-30 flex shrink-0 border-t border-border bg-background/95 backdrop-blur">
			{TABS.map(({ href, label, icon: Icon }) => (
				<Link
					key={href}
					href={href}
					aria-current={active === label ? "page" : undefined}
					className={cn(
						"lh-press lh-tab flex min-h-14 flex-1 flex-col items-center justify-center gap-1 font-ui text-[11px] uppercase tracking-wide transition-colors duration-200",
						active === label ? "text-foreground" : "text-muted-foreground",
					)}
				>
					<Icon className="lh-tab-icon size-5" aria-hidden="true" />
					{label}
				</Link>
			))}
		</nav>
	);
}

/** A list screen: a simple title header, scrolling body and the tab bar. */
export function MobileScreen({ title, tab, actions, children, bodyClassName }: {
	title: string;
	tab: (typeof TABS)[number]["label"];
	actions?: React.ReactNode;
	children: React.ReactNode;
	bodyClassName?: string;
}) {
	return (
		<div className="flex h-dvh min-h-0 flex-col">
			<header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
				<h1 className="font-title text-2xl tracking-tight">{title}</h1>
				<div className="ml-auto flex items-center gap-1">{actions}</div>
			</header>
			<div className={cn("relative min-h-0 flex-1 overflow-y-auto", bodyClassName)}>{children}</div>
			<MobileTabBar active={tab} />
		</div>
	);
}
