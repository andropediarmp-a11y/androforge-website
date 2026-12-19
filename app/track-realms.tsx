"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tracks } from "@/lib/workflow";

export function TrackRealms({ onSelect, problems }: {
  onSelect?: (track: string) => void;
  problems: Partial<Record<string, string>>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(640);
  const [expanded, setExpanded] = useState(false);
  const router = useRouter();

  const syncFrame = useCallback(() => {
    const embedded = frame.current;
    const main = embedded?.contentDocument?.querySelector<HTMLElement>(".realm-main");
    if (main?.offsetHeight) setHeight(main.offsetHeight);
    embedded?.contentWindow?.postMessage({ type: "realm-problems", problems }, location.origin);
  }, [problems]);

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return;
      const data = event.data;
      if (data?.type === "realm-height" && Number.isFinite(data.height) && data.height > 0) setHeight(data.height);
      if (data?.type === "realm-dialog") setExpanded(data.open === true);
      if (data?.type === "realm-selection" && Number.isInteger(data.index)) {
        const track = tracks[data.index];
        if (!track) return;
        if (onSelect) onSelect(track);
        else router.push("/register?track=" + encodeURIComponent(track));
      }
    }
    window.addEventListener("message", receive);
    // The map can finish loading before React hydrates the iframe.
    syncFrame();
    return () => window.removeEventListener("message", receive);
  }, [onSelect, router, syncFrame]);

  useLayoutEffect(() => {
    if (!expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    frame.current?.contentWindow?.postMessage({ type: "realm-dialog-ready" }, location.origin);
    return () => { document.body.style.overflow = previous; };
  }, [expanded]);

  return <div style={{height}}>
    <iframe ref={frame} title="Interactive map of the five track realms" src="/realm-explorer/index.html"
      className={expanded ? "realm-frame realm-expanded" : "realm-frame"}
      loading="lazy" onLoad={syncFrame} />
  </div>;
}
