"use client";

import { useEffect, useState } from "react";
import { istDate } from "@/lib/frontend";

export default function Countdown({ startsAt }: { startsAt: string }) {
  const [seconds, setSeconds] = useState<number>();
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((Date.parse(startsAt) - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startsAt]);

  return <p className="event-countdown">
    {seconds === undefined ? "Starts " + istDate(startsAt) : seconds === 0 ? "The event start time has passed."
      : "Starts in " + Math.floor(seconds / 86400) + "d " + Math.floor(seconds % 86400 / 3600) + "h " +
        Math.floor(seconds % 3600 / 60) + "m " + seconds % 60 + "s"}
  </p>;
}
