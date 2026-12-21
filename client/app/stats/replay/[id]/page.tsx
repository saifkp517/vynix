import type { Metadata } from "next";
import { ReplayPage } from "@/components/replay/ReplayPage";

// An operator page, like /stats.
export const metadata: Metadata = {
  title: "Zentra replay",
  robots: { index: false, follow: false, nocache: true },
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ReplayPage matchId={(await params).id} />;
}
