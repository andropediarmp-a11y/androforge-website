"use client";

import { useEffect, useRef, useState } from "react";

export default function Scanner({ onScan }: { onScan: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const player = video.current;

    async function start() {
      try {
        if (!player || !navigator.mediaDevices) throw new Error();
        const { default: decode } = await import("jsqr");
        if (cancelled) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        player.srcObject = stream;
        await player.play();
        if (cancelled) return;
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error();
        function scan() {
          if (cancelled || !player || !context) return;
          if (player.readyState >= 2 && player.videoWidth) {
            canvas.width = Math.min(640, player.videoWidth);
            canvas.height = Math.round(canvas.width * player.videoHeight / player.videoWidth);
            context.drawImage(player, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const code = decode(image.data, image.width, image.height);
            if (code) { onScan(code.data); return; }
          }
          timer = setTimeout(scan, 120);
        }
        scan();
      } catch {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled) setError("Camera unavailable. Allow camera access or look up the team reference.");
      }
    }

    void start();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (player) player.srcObject = null;
    };
  }, [onScan]);

  return <>{error && <p className="notice error" role="alert">{error}</p>}<video className="scan-video" ref={video} playsInline muted /></>;
}
