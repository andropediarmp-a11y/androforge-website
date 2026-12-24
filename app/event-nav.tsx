"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import button from "./minecraft-button.module.css";
import styles from "./event-nav.module.css";

const inventory = [
  { id: "about", label: "About", href: "/#about", icon: "/top-inventory/book.png", tip: "Discover ANDROFORGE", key: "1" },
  { id: "tracks", label: "Tracks", href: "/#tracks", icon: "/hotbar/default_tool_diamondpick.png", tip: "Explore the Realms", key: "2" },
  { id: "timeline", label: "Timeline", href: "/#timeline", icon: "/top-inventory/map.png", tip: "Follow the Quest Timeline", key: "3" },
  { id: "prizes", label: "Prizes", href: "/#prizes", icon: "/top-inventory/trophy.png", tip: "Discover the Rewards", key: "4" },
  { id: "faq", label: "FAQ", href: "/#faq", icon: "/top-inventory/enchanted-book.png", tip: "Frequently Asked Questions", key: "5" },
  { id: "login", label: "Team Login", href: "/login", icon: "/top-inventory/ender-chest.png", tip: "Access Your Guild", key: "6" },
  { id: "register", label: "Register", href: "/register", icon: "/hotbar/mcl_core_emerald.png", tip: "Register Your Team", key: "7" },
] as const;

export function EventNav({ landing = false }: { landing?: boolean }) {
  const pathname = usePathname();
  const header = useRef<HTMLElement>(null);
  const tray = useRef<HTMLElement>(null);
  const xp = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState("");
  const [tooltip, setTooltip] = useState<{ label: string; x: number }>();
  const current = landing ? active : pathname.startsWith("/register") ? "register"
    : /^\/(login|dashboard|selected|status)(\/|$)/.test(pathname) ? "login" : "";
  const register = inventory[6];

  useEffect(() => {
    if (!landing) return;
    let frame = 0;
    function update() {
      frame = 0;
      const sections = inventory.slice(0, 5).map(({ id }) => document.getElementById(id));
      const scrollY = window.scrollY;
      const range = document.documentElement.scrollHeight - window.innerHeight;
      const headerBottom = header.current?.getBoundingClientRect().bottom ?? 0;
      // Activate a section once it reaches the upper quarter of the visible content.
      const threshold = headerBottom + (window.innerHeight - headerBottom) / 4;
      let visible = "";
      for (const section of sections) {
        if (section && section.getBoundingClientRect().top <= threshold) visible = section.id;
      }
      // A short final section may reach the end of the page before the anchor line.
      const last = sections.at(-1);
      if (last && range > 0 && scrollY >= range - 2 && last.getBoundingClientRect().top < window.innerHeight) {
        visible = last.id;
      }
      setActive(visible);
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    schedule();
    const layout = new ResizeObserver(schedule);
    layout.observe(document.body);
    if (header.current) layout.observe(header.current);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      layout.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [landing]);

  useEffect(() => {
    const scroller = tray.current;
    const slot = scroller?.querySelector<HTMLElement>("[aria-current]");
    if (!scroller || !slot || scroller.scrollWidth <= scroller.clientWidth) return;
    const bounds = scroller.getBoundingClientRect();
    const item = slot.getBoundingClientRect();
    const delta = item.left < bounds.left ? item.left - bounds.left - 6
      : item.right > bounds.right ? item.right - bounds.right + 6 : 0;
    if (delta) scroller.scrollBy({ left: delta, behavior: "instant" });
  }, [current]);

  useEffect(() => {
    const scroller = tray.current;
    const fill = xp.current;
    if (!scroller || !fill) return;
    const slot = scroller.querySelector<HTMLElement>('[aria-current="location"]');

    const updateFill = () => {
      const bounds = fill.getBoundingClientRect();
      const right = slot?.getBoundingClientRect().right ?? bounds.left;
      const progress = bounds.width ? (right - bounds.left) / bounds.width : 0;
      fill.style.setProperty("--xp-progress", String(Math.max(0, Math.min(1, progress))));
    };

    updateFill();
    const layout = new ResizeObserver(updateFill);
    layout.observe(scroller);
    scroller.addEventListener("scroll", updateFill, { passive: true });
    return () => {
      layout.disconnect();
      scroller.removeEventListener("scroll", updateFill);
    };
  }, [current, landing]);

  useEffect(() => {
    if (!landing) return;
    function selectSlot(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey || document.querySelector("dialog[open], [role=dialog][aria-modal=true]") ||
          document.body.style.overflow === "hidden" ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable ||
            event.target.closest("input,textarea,select,button,[role=textbox],[role=dialog],[role=menu],[role=slider]")))) return;
      const item = inventory.find(({ key }) => key === event.key);
      if (!item) return;
      event.preventDefault();
      tray.current?.querySelector<HTMLAnchorElement>(`[data-slot="${item.id}"]`)?.click();
    }
    window.addEventListener("keydown", selectSlot);
    return () => window.removeEventListener("keydown", selectSlot);
  }, [landing]);

  function showTooltip(slot: HTMLAnchorElement, label: string) {
    if (!window.matchMedia("(min-width: 901px)").matches) return;
    const rect = slot.getBoundingClientRect();
    setTooltip({ label, x: rect.left + rect.width / 2 });
  }

  return <header className={`${styles.bar}${landing ? ` ${styles.landing} landing-nav` : ""}`} ref={header}>
    <div className={styles.layout}>
      <div className={styles.host}>
        <img src="/srm-ramapuram.webp" alt="SRM Institute of Science and Technology, Chennai Ramapuram" width={800} height={344} />
      </div>
      <Link className={`brand ${styles.brand}`} href={landing ? "#home" : "/"} aria-label="Andropedia home">
        <img className="brand-mark" src="/andropedia-navbar.webp" width={192} height={162} alt="" />
      </Link>
      <Link className={`${button.button} ${button.grass} ${styles.mobileRegister}`} href={register.href}>Register</Link>
      <div className={styles.inventory}>
        <nav ref={tray} className={styles.tray} aria-label="Main navigation" onScroll={() => setTooltip(undefined)}
          onKeyDown={event => {
            if (event.key === "Escape") setTooltip(undefined);
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            const slots = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>("a"));
            const index = slots.indexOf(document.activeElement as HTMLAnchorElement);
            if (index < 0) return;
            const next = slots[index + (event.key === "ArrowRight" ? 1 : -1)];
            if (!next) return;
            event.preventDefault();
            next.focus();
          }}>
          {inventory.map(item => {
            const inPage = landing && item.href.startsWith("/#");
            const SlotLink = inPage ? "a" : Link;
            return <SlotLink key={item.id} href={inPage ? item.href.slice(1) : item.href}
              className={styles.slot} data-slot={item.id} aria-current={current === item.id ? landing ? "location" : "page" : undefined}
              aria-keyshortcuts={landing ? item.key : undefined}
              onPointerEnter={event => { if (event.pointerType === "mouse") showTooltip(event.currentTarget, item.tip); }}
              onPointerLeave={() => setTooltip(undefined)}
              onFocus={event => { if (event.currentTarget.matches(":focus-visible")) showTooltip(event.currentTarget, item.tip); }}
              onBlur={() => setTooltip(undefined)} onClick={() => setTooltip(undefined)}>
              <img src={item.icon} width={24} height={24} alt="" /><span>{item.label}</span>
            </SlotLink>;
          })}
        </nav>
        {landing && <div className={styles.experience} aria-hidden="true"><span ref={xp} /></div>}
      </div>
    </div>
    {tooltip && <span className={styles.tooltip} aria-hidden="true" style={{ left: `clamp(132px, ${tooltip.x}px, calc(100% - 132px))` }}>{tooltip.label}</span>}
  </header>;
}
