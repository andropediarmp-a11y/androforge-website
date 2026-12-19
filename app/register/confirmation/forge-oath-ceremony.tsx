"use client";

import { useEffect, useRef, useState } from "react";
import type { RegistrationResult } from "@/lib/round-workflow";
import styles from "./forge-oath.module.css";
import { oathArtwork } from "./oath-artwork";

const duration = 3800;

function AdvancementToast() {
  return <div className={styles.toast} aria-hidden="true">
    <span className={styles.swords}>
      <img src="/hotbar/default_tool_diamondsword.png" alt="" width={16} height={16} />
      <img src="/hotbar/default_tool_diamondsword.png" alt="" width={16} height={16} />
    </span>
    <span><strong>Advancement Made!</strong><br />United by the Forge</span>
  </div>;
}

export function ForgeOathCeremony({ team, autoPlay, onContinue }: {
  team: RegistrationResult;
  autoPlay: boolean;
  onContinue: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const landscape = useRef<HTMLImageElement>(null);
  const huddle = useRef<HTMLImageElement>(null);
  const skipped = useRef(false);

  useEffect(() => {
    if (!autoPlay) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const key = "andropedia.forge-oath." + team.teamReference;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch { /* The receipt stays in memory when browser storage is unavailable. */ }
    if (reduced.matches) return;
    let cancelled = false;
    let timer: number | undefined;
    void Promise.allSettled([landscape.current?.decode(), huddle.current?.decode()]).then(results => {
      if (cancelled || skipped.current || reduced.matches || results.some(result => result.status === "rejected")) return;
      try {
        sessionStorage.setItem(key, "seen");
      } catch { /* The receipt stays in memory when browser storage is unavailable. */ }
      setPlaying(true);
      timer = window.setTimeout(() => setPlaying(false), duration);
    });
    const stopForReducedMotion = () => { if (reduced.matches) setPlaying(false); };
    reduced.addEventListener("change", stopForReducedMotion);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      reduced.removeEventListener("change", stopForReducedMotion);
    };
  }, [autoPlay, team.teamReference]);

  return <section className={styles.ceremony} aria-label="The Forge Oath" data-playing={playing || undefined}>
    <div className={styles.ceremonyHeader}>
      <p className={styles.ceremonyTitle}>Guild Forged</p>
      <p className={styles.teamName} title={team.name}>Team {team.name}</p>
      <p className={styles.motto}>Four minds. One mission. One quest.</p>
    </div>
    <button className={styles.skip} type="button" onClick={() => { skipped.current = true; setPlaying(false); onContinue(); }}>
      {playing ? "Skip cinematic" : "View confirmation"}
    </button>
    <div className={styles.scene}>
      <div className={styles.composition}>
        <img ref={landscape} className={styles.landscape} src={oathArtwork.landscape} alt="" width={1672} height={941} decoding="async" />
        <img ref={huddle} className={styles.huddle} src={oathArtwork.huddle}
          alt="Four cloaked adventurers touch diamond swords over a lantern-lit stone platform."
          width={1672} height={557} fetchPriority="high" decoding="async" />
        <div className={styles.swordLight} aria-hidden="true" />
        <ol className={styles.tags} aria-label="Guild members">
          {team.memberNames.map((name, index) => <li className={styles.tag} data-position={index + 1} key={index}>
            <span title={name}>{name}</span>
            {index === 0 && <em>Team Leader</em>}
          </li>)}
        </ol>
      </div>
      {playing && <AdvancementToast />}
    </div>
    <p className={styles.questBegins}>Your Quest Begins</p>
  </section>;
}
