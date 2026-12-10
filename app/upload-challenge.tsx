"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { turnstileAction, resetUploadChallenge } from "@/lib/workflow";

type Turnstile = {
  render(container: HTMLElement, options: { sitekey: string; action: string; size: string; "error-callback": () => void }): string;
  reset(id: string): void;
  remove(id: string): void;
};

export function UploadChallenge() {
  const sitekey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const el = container.current;
    const turnstile = (window as Window & { turnstile?: Turnstile }).turnstile;
    const form = el?.closest("form");
    if (!ready || !sitekey || !turnstile || !el || !form) return;
    const id = turnstile.render(el, {
      sitekey, action: turnstileAction, size: "flexible", "error-callback": () => setError(true),
    });
    function reset() {
      setError(false);
      turnstile?.reset(id);
    }
    form.addEventListener(resetUploadChallenge, reset);
    return () => {
      form.removeEventListener(resetUploadChallenge, reset);
      turnstile.remove(id);
    };
  }, [ready, sitekey]);

  if (!sitekey) return null;
  return <>
    <Script id="andropedia-turnstile" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      onReady={() => setReady(true)} onError={() => setError(true)} />
    <div ref={container} />
    {error && <p className="notice error" role="alert">Verification is unavailable. Refresh the page and try again.</p>}
  </>;
}
