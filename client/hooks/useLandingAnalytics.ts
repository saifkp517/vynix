import { useEffect } from "react";
import { landingOpened } from "@/lib/analytics";

/** Page views, clicks and leaving the site, for the landing page only. */
export function useLandingAnalytics() {
  useEffect(landingOpened, []);
}
