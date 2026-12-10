"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./minecraft-hotbar.module.css";

const items = [
  ["Home", "#home", "default_tool_diamondsword"],
  ["Explore Tracks", "#tracks", "default_tool_diamondpick"],
  ["Problem Statements", "#problem-statements", "mcl_enchanting_book_enchanted"],
  ["Event Timeline", "#timeline", "mcl_clock_clock_03"],
  ["Sponsors", "#sponsors", "mcl_core_emerald"],
  ["Rules", "#rules", "mcl_books_book_written"],
  ["FAQ", "#faq", "mcl_compass_compass_03"],
  ["My Team / Dashboard", "/dashboard", "chest"],
  ["Register Now", "/register", "mcl_throwing_ender_pearl"],
  ["Help and Support", "#support", "mcl_shield"],
] as const;

export function MinecraftHotbar() {
  const nav = useRef<HTMLElement>(null);
  const [selected, select] = useState(0);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input,textarea,select,[role=textbox]")))) return;
      if (/^[1-9]$/.test(event.key)) {
        event.preventDefault();
        nav.current?.querySelector<HTMLAnchorElement>(`[data-key="${event.key}"]`)?.click();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return <div className={styles.scene}><nav ref={nav} className={styles.hud} aria-label="Inventory shortcuts">
    {items.map(([label, href, sprite], i) => <a key={href} href={href} data-key={i+1} aria-label={label}
      aria-keyshortcuts={i < 9 ? String(i+1) : undefined} data-active={selected === i} onClick={() => select(i)}
      style={{left: ((i === 9 ? 3 : 31 + i*20)/212*100) + "%"}}>
      <img alt="" src={`/hotbar/${sprite}.png`} /><span>{label}</span>
    </a>)}
  </nav></div>;
}
