"use client";

import { useEffect, useRef, useState } from "react";
import { SettingsDialogBody } from "@/components/settings/settings-dialog.tsx";
import { MOBILE_ROOT, openMobileScreen } from "./mobile-routes";
import { PHONE_DATA_CHANGED } from "./offline/phone-runtime";

/** /m/settings — the desktop Settings content as a full screen. The
 *  mobile CSS stacks its section list above the content. */
export function MobileSettings() {
	// The phone's copy shows at once. If the computer's settings turn out to
	// differ, read them again, but never under someone who is typing.
	const [version, setVersion] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const onChanged = () => {
			const typing = document.activeElement?.matches("input, textarea, [contenteditable]") && root.current?.contains(document.activeElement);
			if (!typing) setVersion((current) => current + 1);
		};
		window.addEventListener(PHONE_DATA_CHANGED, onChanged);
		return () => window.removeEventListener(PHONE_DATA_CHANGED, onChanged);
	}, []);
	return (
		<div className="lh-tab-screen flex min-h-0 flex-col">
			<div ref={root} className="lh-mobile-settings min-h-0 flex-1" data-testid="mobile-settings"
				// Keep the chosen section's tab in view in the scrolling strip.
				onClickCapture={(event) => {
					const tab = (event.target as Element).closest("[data-settings-nav] button");
					tab?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
				}}>
				<SettingsDialogBody refresh={version} onClose={() => openMobileScreen(MOBILE_ROOT)} />
			</div>
		</div>
	);
}
