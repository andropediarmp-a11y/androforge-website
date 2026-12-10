import type { CSSProperties, ReactNode } from "react";
import styles from "./minecraft-stone-panel.module.css";

type StonePanelProps = {
  id: string;
  heading: string;
  children: ReactNode;
  itemFrame?: string | false;
  lanterns?: boolean;
  vines?: boolean;
  borderThickness?: string;
  maxWidth?: string;
  animate?: boolean;
};

export function MinecraftStonePanel({
  id, heading, children, itemFrame = "/about-plaque/pickaxe.webp",
  lanterns = true, vines = true, borderThickness, maxWidth, animate = true,
}: StonePanelProps) {
  const headingId = `${id}-heading`;
  const dimensions = { "--plaque-edge": borderThickness, "--plaque-max-width": maxWidth } as CSSProperties;

  return <section id={id} aria-labelledby={headingId} className={styles.section} style={dimensions}>
    <div className={styles.board} data-animate={animate || undefined}>
      <div className={styles.art} aria-hidden="true">
        <div className={styles.surface} />
        <div className={styles.top} />
        <div className={styles.bottom} />
        <div className={styles.leftEdge} />
        <div className={styles.rightEdge} />
        <div className={styles.topLeft} />
        <div className={styles.topRight} />
        <div className={styles.bottomLeft} />
        <div className={styles.bottomRight} />
        {itemFrame && <img className={styles.itemFrame} src={itemFrame} alt="" width={516} height={97} />}
        <div className={styles.ember} />
        {vines && <>
          <div className={styles.vinesLeft} /><div className={styles.vinesRight} />
          <div className={styles.trailLeft} /><div className={styles.trailRight} />
        </>}
        {lanterns && <><div className={styles.lanternLeft} /><div className={styles.lanternRight} /></>}
      </div>
      <div className={styles.content}>
        <h2 id={headingId} className={styles.heading}>{heading}</h2>
        <div className={styles.copy}>{children}</div>
      </div>
    </div>
  </section>;
}
