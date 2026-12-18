import { MobileGraph } from "@/components/mobile/mobile-graph";
import { readSettingsRecord } from "@/src/server";
import { resolveSettings } from "@/src/core";

export const dynamic = "force-dynamic";

export default function MobileGraphPage() {
	const rendering = resolveSettings(readSettingsRecord() ?? null).graph.rendering;
	return <MobileGraph rendering={rendering} />;
}
