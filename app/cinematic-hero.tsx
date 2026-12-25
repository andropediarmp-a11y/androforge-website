"use client";

import { useEffect, useRef, type ReactNode } from "react";
import styles from "./cinematic-hero.module.css";

const panorama = { width: 1536, height: 1024, focusX: 745, focusY: 720 };
const revealEnd = 0.4;
const holdEnd = 0.65;

function clamp(value: number, minimum = 0, maximum = 1) {
  return Math.min(maximum, Math.max(minimum, value));
}

function interpolate(from: number, to: number, progress: number) {
  return from + (to - from) * progress;
}

function ease(from: number, to: number, progress: number) {
  const t = clamp((progress - from) / (to - from));
  return t * t * (3 - 2 * t);
}

export function CinematicHero({ navigation, children }: { navigation: ReactNode; children: ReactNode }) {
  const journeyRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLDivElement>(null);
  const foregroundRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const journey = journeyRef.current;
    const stage = stageRef.current;
    const camera = cameraRef.current;
    const foreground = foregroundRef.current;
    const copy = copyRef.current;
    const skip = skipRef.current;
    if (!journey || !stage || !camera || !foreground || !copy || !skip) return;

    const staticScene = window.matchMedia("(prefers-reduced-motion: reduce), (max-height: 520px)");
    let frame = 0;
    let width = 0;
    let height = 0;
    let startScale = 1;
    let endScale = 1;
    let mobile = false;
    let inView = true;
    let pinnedSpan = 1;

    function setCopyVisible(visible: boolean) {
      if (!copy || !skip || copy.inert === !visible) return;
      if (!visible && copy.contains(document.activeElement)) skip.focus({ preventScroll: true });
      copy.inert = !visible;
      if (visible) copy.removeAttribute("aria-hidden");
      else copy.setAttribute("aria-hidden", "true");
    }

    function render() {
      frame = 0;
      if (!journey || !stage || !camera || !foreground || staticScene.matches) return;

      const travel = -journey.getBoundingClientRect().top;
      const entrance = ease(0, revealEnd, travel / pinnedSpan);
      const progress = clamp((travel / pinnedSpan - holdEnd) / (1 - holdEnd));
      const zoom = ease(0, 1, progress);
      const scale = Math.exp(interpolate(Math.log(startScale), Math.log(endScale), zoom));
      const subjectX = interpolate(mobile ? 0.50 : 0.76, mobile ? 0.5 : 0.61, zoom) * width;
      const subjectY = interpolate(mobile ? 0.81 : 0.59, 0.73, zoom) * height;
      const x = clamp(subjectX - panorama.focusX * scale, width - panorama.width * scale, 0);
      const y = clamp(subjectY - panorama.focusY * scale, height - panorama.height * scale, 0);
      camera.style.transform = `translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, 0) scale(${scale.toFixed(6)})`;
      foreground.style.transform = `translate3d(0, ${-3 * (1 - zoom)}px, 0) scale(${1 + 0.019 * (1 - zoom)})`;

      const copyFade = ease(0, 1, progress);
      const paper = 1 - ease(0.06, 0.55, progress);
      stage.style.setProperty("--cinematic-paper", paper.toFixed(4));
      stage.style.setProperty("--cinematic-copy", (entrance * (1 - copyFade)).toFixed(4));
      stage.style.setProperty("--cinematic-copy-y", `${(1 - entrance) * 36 - (mobile ? 34 : 68) * copyFade}px`);
      stage.style.setProperty("--cinematic-exit", ease(0.08, 0.70, progress).toFixed(4));
      stage.dataset.tone = paper > 0.61 ? "paper" : "world";
      setCopyVisible(entrance > 0.08 && copyFade < 0.985);
      stage.dataset.entering = String(entrance < 0.08);

    }

    function schedule() {
      if (inView && !frame && !staticScene.matches) frame = requestAnimationFrame(render);
    }

    function measure() {
      if (!journey || !stage || !camera || !foreground) return;
      if (staticScene.matches) {
        delete journey.dataset.motion;
        delete stage.dataset.entering;
        stage.removeAttribute("style");
        stage.dataset.tone = "paper";
        camera.style.removeProperty("transform");
        foreground.style.removeProperty("transform");
        setCopyVisible(true);
        return;
      }

      journey.dataset.motion = "on";
      width = stage.clientWidth;
      height = stage.clientHeight;
      pinnedSpan = Math.max(1, journey.offsetHeight - height);
      mobile = width <= 650;
      const horizontalFit = width / (2 * Math.min(panorama.focusX, panorama.width - panorama.focusX));
      endScale = Math.max(horizontalFit, height / panorama.height) * 1.005;
      startScale = endScale * (mobile ? 1.24 : 1.62);
      schedule();
    }

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(stage);
    resizeObserver.observe(journey);
    const visibility = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) schedule();
    });
    visibility.observe(journey);
    staticScene.addEventListener("change", measure);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    window.addEventListener("pageshow", measure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibility.disconnect();
      staticScene.removeEventListener("change", measure);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pageshow", measure);
      copy.inert = false;
      copy.removeAttribute("aria-hidden");
    };
  }, []);

  return <section id="home" className={styles.journey} ref={journeyRef} aria-label="AndroForge introduction">
    <div className={styles.stage} ref={stageRef} data-tone="paper">
      <div className={styles.visual} aria-hidden="true">
        <div className={styles.camera} ref={cameraRef}>
          <picture>
            <source media="(max-width: 650px)" srcSet="/cinematic-panorama-mobile.webp?v=2" />
            <img src="/cinematic-panorama-optimized.webp?v=2" srcSet="/cinematic-panorama-optimized.webp?v=2 1x, /cinematic-panorama-optimized-2x.webp?v=2 2x" width={panorama.width} height={panorama.height} alt="" fetchPriority="high" />
          </picture>
          <div className={styles.foreground} ref={foregroundRef} />
        </div>
        <div className={styles.atmosphere} />
        <div className={styles.paper} />
        <div className={styles.exit} />
      </div>
      <div className={styles.navigation}>{navigation}</div>
      <div className={styles.copy} ref={copyRef}>{children}</div>
      <div className={styles.footer}>
        <button type="button" className={styles.enter} onClick={() => {
          const journey = journeyRef.current;
          const stage = stageRef.current;
          if (!journey || !stage) return;
          window.scrollBy({ top: journey.getBoundingClientRect().top + revealEnd * (journey.offsetHeight - stage.clientHeight), behavior: "smooth" });
        }}>Reveal menu <span aria-hidden="true">&darr;</span></button>
        <a ref={skipRef} className={styles.skip} href="#tracks">Explore the realms <span aria-hidden="true">↓</span></a>
      </div>
    </div>
  </section>;
}
