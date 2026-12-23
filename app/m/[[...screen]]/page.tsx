import { MobileApp } from "@/components/mobile/mobile-app";

export const dynamic = "force-dynamic";

/** Every phone screen. The page itself carries no session data, so the phone
 *  can keep one copy of it and open any screen without the computer. */
export default function MobilePage() {
	return <MobileApp />;
}
