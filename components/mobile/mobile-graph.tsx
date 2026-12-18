"use client";

import { useState } from "react";
import { GraphView } from "@/components/graph-view";
import { MinimalHome } from "@/components/minimal-home";
import { MobileTabBar } from "./mobile-shell";

/** /m/graph — the home knowledge graph (or the chains view when graph
 *  rendering is off), full screen above the tab bar. */
export function MobileGraph({ rendering }: { rendering: boolean }) {
	const [folderFilterSlot, setFolderFilterSlot] = useState<HTMLElement | null>(null);
	const [chainSelectOpen, setChainSelectOpen] = useState(false);
	return (
		<div className="flex h-dvh min-h-0 flex-col">
			<div className="lh-mobile-graph relative min-h-0 flex-1 overflow-hidden" data-testid="mobile-graph">
				<main className="absolute inset-0">
					{rendering ? (
						<GraphView folderFilterSlot={folderFilterSlot} chainSelectOpen={chainSelectOpen} onChainSelectClose={() => setChainSelectOpen(false)} />
					) : (
						<MinimalHome chainSelectOpen={chainSelectOpen} onChainSelectClose={() => setChainSelectOpen(false)} />
					)}
				</main>
				{rendering && (
					<div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 py-2">
						<div ref={setFolderFilterSlot} className="pointer-events-auto empty:hidden" />
					</div>
				)}
			</div>
			<MobileTabBar active="Graph" />
		</div>
	);
}
