import type { Metadata, Viewport } from "next";
import { StatsDashboard } from "@/components/stats/StatsDashboard";

// An operator page: not linked from the game, and kept out of search results.
export const metadata: Metadata = {
  title: "Zentra stats",
  robots: { index: false, follow: false, nocache: true },
};

// The game's layout blocks zooming; this page is for reading, so allow it.
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function StatsPage() {
  return <StatsDashboard />;
}
