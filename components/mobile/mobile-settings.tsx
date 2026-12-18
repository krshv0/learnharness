"use client";

import { useRouter } from "next/navigation";
import { SettingsDialogBody } from "@/components/settings/settings-dialog.tsx";
import { MOBILE_ROOT } from "./mobile-routes";
import { MobileTabBar } from "./mobile-shell";

/** /m/settings — the desktop Settings content as a full screen. The
 *  mobile CSS stacks its section list above the content. */
export function MobileSettings() {
	const router = useRouter();
	return (
		<div className="flex h-dvh min-h-0 flex-col">
			<div className="lh-mobile-settings min-h-0 flex-1" data-testid="mobile-settings">
				<SettingsDialogBody onClose={() => router.push(MOBILE_ROOT)} />
			</div>
			<MobileTabBar active="Settings" />
		</div>
	);
}
