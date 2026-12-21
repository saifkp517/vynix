"use client";

import dynamic from "next/dynamic";

// Browser only, like the game page: sound and canvas setup need `window`.
export const ReplayPage = dynamic(() => import("./ReplayViewer"), { ssr: false });
