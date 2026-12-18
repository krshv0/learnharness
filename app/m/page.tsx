import { MobileSessions } from "@/components/mobile/mobile-sessions";

export const dynamic = "force-dynamic";

/** Phone home: the session list (same records as the desktop sidebar). */
export default function MobileHomePage() {
	return <MobileSessions />;
}
