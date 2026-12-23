import { useEffect } from "react";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = "https://us.i.posthog.com";

let onLanding = false;
let started = false;

/**
 * PostHog for the landing page only: page views, clicks and leaving the site.
 * The game's pages open without a reload, so PostHog stays in memory after the
 * landing page closes: before_send drops everything until it is open again.
 * Does nothing without NEXT_PUBLIC_POSTHOG_KEY.
 */
export function useLandingAnalytics() {
  useEffect(() => {
    if (!KEY) return;
    let closed = false;
    onLanding = true;

    // Loaded after the page, so it doesn't slow the first paint.
    import("posthog-js")
      .then(({ default: posthog }) => {
        if (closed) return;
        if (!started) {
          started = true;
          posthog.init(KEY, {
            api_host: HOST,
            before_send: (event) => (onLanding ? event : null),
            capture_pageview: false, // sent below, each time the page opens
            capture_pageleave: true,
            // These would keep working in the background during a match.
            disable_session_recording: true,
            disable_surveys: true,
            capture_performance: false,
            capture_heatmaps: false,
            capture_dead_clicks: false,
            capture_exceptions: false,
            advanced_disable_flags: true,
          });
        }
        posthog.capture("$pageview");
      })
      .catch(() => {}); // blocked or offline: the game works without it

    return () => {
      closed = true;
      onLanding = false;
    };
  }, []);
}
