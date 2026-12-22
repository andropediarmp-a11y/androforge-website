"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { usePathname } from "next/navigation";

const publicPaths = new Set(["/", "/register", "/privacy"]);

function beforeSend(event: BeforeSendEvent) {
  const url = new URL(event.url);
  if (event.type !== "pageview" || !publicPaths.has(url.pathname)) return null;
  return { ...event, url: url.origin + url.pathname };
}

export function PublicAnalytics() {
  const pathname = usePathname();
  return publicPaths.has(pathname) ? <Analytics beforeSend={beforeSend} /> : null;
}
