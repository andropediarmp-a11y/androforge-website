"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { roundTimeline } from "@/lib/round-workflow";
import styles from "./minecraft-railway-timeline.module.css";
import { createRailwaySound } from "./railway-sound";

type Milestone = (typeof roundTimeline)[number];
type Point = { x: number; y: number };

const assets = "/railway-timeline/";
const stations = [
  [238, 111, "#ffd18d"],
  [226, 102, "#8dd3ff"],
  [187, 118, "#ffda92"],
  [247, 106, "#c395f5"],
  [246, 130, "#ffd17d"],
  [231, 113, "#c395f5"],
  [279, 103, "#aedf8e"],
  [323, 170, "#d78cf8"],
] as const;
const bridgeSpans = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7]];

function RailwayStation({ milestone, index, now }: { milestone: Milestone; index: number; now: number }) {
  const [width, height, accent] = stations[index];
  const start = "at" in milestone ? Date.parse(milestone.at) : 0;
  const status = !("at" in milestone) ? "Open" : now < start ? "Upcoming" : "until" in milestone && now < Date.parse(milestone.until)
    ? "Scheduled window" : "Scheduled date reached";
  return <li className={styles.station} style={{ "--station-accent": accent } as CSSProperties} data-rail-station>
    <span className={styles.stop} data-rail-stop aria-hidden="true" />
    <div className={styles.building} aria-hidden="true">
      <div className={styles.stationLight} />
      <div className={styles.stationSprite}>
        <img src={assets + milestone.id + ".webp"} alt="" width={width} height={height} loading="lazy" decoding="async" />
        {milestone.id === "portal" && <img className={styles.portalLight} src={assets + "portal-light.webp"} alt=""
          width={67} height={63} loading="lazy" decoding="async" />}
      </div>
    </div>
    <div className={styles.sign}>
      <h3><span className={styles.number} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{milestone.title}</h3>
      <time dateTime={"at" in milestone ? milestone.at : undefined}>{milestone.date}</time>
      <span className={styles.srOnly}>{status}</span>
      {"note" in milestone && <p>{milestone.note}</p>}
      {"detail" in milestone && <details className={styles.details}>
        <summary>{index === 0 ? "Team eligibility" : index === 4 ? "Seat confirmation" : "Waitlist invitations"}</summary>
        <p>{milestone.detail}</p>
      </details>}
      {index === 0 && <Link className={styles.stationLink} href="/register">Register now</Link>}
    </div>
  </li>;
}

function railwayPath(stops: Point[], width: number, desktop: boolean) {
  const first = stops[0];
  const start = desktop ? { x: Math.max(27, first.x - 205), y: first.y + 6 } : { x: first.x, y: Math.max(8, first.y - 80) };
  return stops.reduce((path, point, index) => {
    const previous = stops[index - 1] ?? start;
    if (!desktop) {
      const mid = (previous.y + point.y) / 2;
      return path + ` C ${previous.x} ${mid}, ${point.x} ${mid}, ${point.x} ${point.y}`;
    }
    if (index === 4) {
      const edge = width - 16;
      return path + ` C ${edge} ${previous.y}, ${edge} ${point.y}, ${point.x} ${point.y}`;
    }
    const step = (point.x - previous.x) / 3;
    const sag = index % 2 ? 13 : -9;
    return path + ` C ${previous.x + step} ${previous.y + sag}, ${point.x - step} ${point.y + sag}, ${point.x} ${point.y}`;
  }, `M ${start.x} ${start.y}`);
}

function railSample(path: SVGPathElement, offset: number, length: number) {
  const point = path.getPointAtLength(offset);
  const before = path.getPointAtLength(Math.max(0, offset - 1));
  const after = path.getPointAtLength(Math.min(length, offset + 1));
  return { point, angle: Math.atan2(after.y - before.y, after.x - before.x) };
}

function drawRails(path: SVGPathElement, length: number) {
  const left = [], right = [], ties = [];
  const samples: { point: DOMPoint; offset: number }[] = [];
  const segments = Math.ceil(length / 4);
  for (let i = 0; i <= segments; i++) {
    const offset = length * i / segments;
    const { point, angle } = railSample(path, offset, length);
    samples.push({ point, offset });
    const nx = -Math.sin(angle), ny = Math.cos(angle);
    const command = i === 0 ? "M" : "L";
    left.push(`${command}${(point.x + 6 * nx).toFixed(1)},${(point.y + 6 * ny).toFixed(1)}`);
    right.push(`${command}${(point.x - 6 * nx).toFixed(1)},${(point.y - 6 * ny).toFixed(1)}`);
    if (i % 3 === 0) {
      ties.push(`M${(point.x + 10 * nx).toFixed(1)},${(point.y + 10 * ny).toFixed(1)}L${(point.x - 10 * nx).toFixed(1)},${(point.y - 10 * ny).toFixed(1)}`);
    }
  }
  return { steel: left.join("") + right.join(""), ties: ties.join(""), samples };
}

export function MinecraftRailwayTimeline({ now }: { now: number }) {
  const journey = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const rails = useRef<SVGSVGElement>(null);
  const center = useRef<SVGPathElement>(null);
  const couplings = useRef<SVGPathElement>(null);
  const id = useId();
  const context = useRef<AudioContext | null>(null);
  const sound = useRef<ReturnType<typeof createRailwaySound> | null>(null);
  const soundEnabled = useRef(false);
  const [soundOn, setSoundOn] = useState(false);

  function toggleSound() {
    if (soundEnabled.current) {
      soundEnabled.current = false;
      setSoundOn(false);
      sound.current?.quiet();
      return;
    }
    if (!window.AudioContext) return;
    const audio = context.current ?? new AudioContext();
    context.current = audio;
    sound.current ??= createRailwaySound(audio);
    soundEnabled.current = true;
    setSoundOn(true);
    void audio.resume().catch(() => {
      if (context.current !== audio) return;
      soundEnabled.current = false;
      setSoundOn(false);
    });
  }

  useEffect(() => {
    const run = journey.current;
    const area = scene.current;
    const svg = rails.current;
    const path = center.current;
    if (!run || !area || !svg || !path) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const desktopQuery = matchMedia("(min-width: 1200px)");
    const stops = [...area.querySelectorAll<HTMLElement>("[data-rail-stop]")];
    const stationNodes = [...area.querySelectorAll<HTMLElement>("[data-rail-station]")];
    const piers = [...area.querySelectorAll<HTMLElement>("[data-rail-pier]")];
    const train = [...area.querySelectorAll<HTMLElement>("[data-rail-car]")];
    let frame = 0;
    let length = 0;
    let distances: number[] = [];
    let pinnedTravel = 0;
    let pinTop = 0;
    let carSpacing = 0;
    let lastOffset: number | undefined;
    let lastFrame = 0;
    let soundStop: number | undefined;

    function quietTrain() {
      window.clearTimeout(soundStop);
      sound.current?.quiet();
    }

    function render(now: number) {
      frame = 0;
      if (!run || !area || !path || !length) return;
      const box = area.getBoundingClientRect();
      const start = Math.min(210, innerHeight * .28);
      const distance = Math.max(box.height * .48, box.height + start - innerHeight * .53);
      const travel = pinnedTravel ? (pinTop - run.getBoundingClientRect().top) / pinnedTravel : (start - box.top) / distance;
      const progress = reduced.matches ? 0 : Math.max(0, Math.min(1, travel));
      const leadIn = carSpacing * (train.length - 1);
      const offset = leadIn + (length - leadIn) * progress;
      const desktop = desktopQuery.matches;
      const moved = lastOffset === undefined ? 0 : Math.abs(offset - lastOffset);
      const speed = moved * 1000 / Math.max(16, now - lastFrame);
      lastOffset = offset;
      lastFrame = now;
      if (soundEnabled.current && sound.current && moved > 0.4 && !reduced.matches && !document.hidden) {
        const cartY = box.top + path.getPointAtLength(offset).y * box.height / area.clientHeight;
        if (cartY > 0 && cartY < innerHeight) {
          sound.current.move(speed);
          window.clearTimeout(soundStop);
          soundStop = window.setTimeout(quietTrain, 130);
        } else quietTrain();
      } else if (reduced.matches) quietTrain();
      const links: string[] = [];
      train.forEach((car, index) => {
        const carOffset = offset - index * carSpacing;
        const { point, angle } = railSample(path, carOffset, length);
        const tilt = desktop ? Math.sin(angle) * 12 : 0;
        const flip = desktop && Math.cos(angle) < -.04 ? -1 : 1;
        car.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -89%) rotate(${tilt}deg) scaleX(${flip})`;
        car.dataset.ready = "true";
        if (index > 0) {
          const rear = path.getPointAtLength(carOffset + carSpacing * .22);
          const front = path.getPointAtLength(carOffset + carSpacing * .78);
          links.push(`M${rear.x},${rear.y - 4}L${front.x},${front.y - 4}`);
        }
      });
      couplings.current?.setAttribute("d", links.join(""));
      stationNodes.forEach((station, index) => {
        const visited = !reduced.matches && offset + 26 >= distances[index];
        station.toggleAttribute("data-rail-visited", visited);
      });
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(render);
    }

    function measure() {
      if (!run || !area || !svg || !path || !area.clientWidth || !area.clientHeight) return;
      lastOffset = undefined;
      quietTrain();
      const desktop = desktopQuery.matches;
      const navigation = document.querySelector<HTMLElement>(".landing-nav");
      pinTop = (navigation?.offsetHeight ?? 64) + 12;
      const canPin = desktop && !reduced.matches && innerHeight >= 560;
      const scaledHeight = Math.min(area.clientHeight, innerHeight - pinTop - 16);
      const scale = canPin ? scaledHeight / area.clientHeight : 1;
      pinnedTravel = canPin ? Math.max(1800, innerHeight * 2.65) : 0;
      run.toggleAttribute("data-rail-pinned", canPin);
      run.style.setProperty("--rail-pin-top", `${pinTop}px`);
      run.style.setProperty("--rail-live-height", `${scaledHeight}px`);
      run.style.setProperty("--rail-travel", `${Math.ceil(pinnedTravel + innerHeight * .25)}px`);
      run.style.setProperty("--rail-scale", String(scale));
      const box = area.getBoundingClientRect();
      const points = stops.map(stop => {
        const bounds = stop.getBoundingClientRect();
        return { x: (bounds.left - box.left) / scale, y: (bounds.top - box.top) / scale };
      });
      const route = railwayPath(points, area.clientWidth, desktop);
      svg.setAttribute("viewBox", `0 0 ${area.clientWidth} ${area.clientHeight}`);
      path.setAttribute("d", route);
      length = path.getTotalLength();
      carSpacing = Math.min(desktop ? area.clientWidth * .053 : 43, length / 3);
      const { steel, ties, samples } = drawRails(path, length);
      for (const rail of svg.querySelectorAll<SVGPathElement>("[data-rail-bed]")) rail.setAttribute("d", route);
      for (const rail of svg.querySelectorAll<SVGPathElement>("[data-rail-steel]")) rail.setAttribute("d", steel);
      svg.querySelector("[data-rail-ties]")?.setAttribute("d", ties);

      distances = points.map(point => {
        let closest = 0, least = Infinity;
        for (const { point: sample, offset } of samples) {
          const distance = (sample.x - point.x) ** 2 + (sample.y - point.y) ** 2;
          if (distance < least) { closest = offset; least = distance; }
        }
        return closest;
      });
      if (desktop) {
        piers.forEach((pier, index) => {
          const [from, to] = bridgeSpans[index];
          const point = path.getPointAtLength((distances[from] + distances[to]) / 2);
          pier.style.left = `${point.x}px`;
          pier.style.top = `${point.y + 5}px`;
        });
      }
      schedule();
    }

    const observer = new ResizeObserver(measure);
    observer.observe(area);
    desktopQuery.addEventListener("change", measure);
    reduced.addEventListener("change", measure);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    document.addEventListener("visibilitychange", quietTrain);
    measure();
    return () => {
      observer.disconnect();
      desktopQuery.removeEventListener("change", measure);
      reduced.removeEventListener("change", measure);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", measure);
      document.removeEventListener("visibilitychange", quietTrain);
      cancelAnimationFrame(frame);
      quietTrain();
      if (context.current) void context.current.close().catch(() => {});
      context.current = null;
      sound.current = null;
    };
  }, []);

  return <section id="timeline" className={styles.timeline} aria-labelledby="timeline-heading">
    <header className={styles.heading}>
      <img src={assets + "heading-frame.webp"} alt="" width={663} height={175} loading="lazy" />
      <h2 id="timeline-heading">Event Timeline</h2>
    </header>
    <button type="button" className={styles.soundControl} aria-pressed={soundOn} onClick={toggleSound}>
      Rail sound
    </button>
    <div className={styles.journey} ref={journey} data-rail-journey>
    <div className={styles.viewport}>
    <div className={styles.railway} ref={scene}>
      <div className={styles.piers} aria-hidden="true">
        {bridgeSpans.map(([from, to]) => <span key={`${from}-${to}`} data-rail-pier />)}
      </div>
      <svg className={styles.rails} ref={rails} aria-hidden="true">
        <defs>
          <pattern id={id + "-stone"} width="40" height="26" patternUnits="userSpaceOnUse">
            <image href={assets + "rail-stone.webp"} width="40" height="26" />
          </pattern>
          <pattern id={id + "-sleeper"} width="17" height="8" patternUnits="userSpaceOnUse">
            <image href={assets + "sleeper.webp"} width="17" height="8" />
          </pattern>
        </defs>
        <path ref={center} fill="none" stroke="none" />
        <path data-rail-bed stroke="#0b0e18" strokeWidth="31" transform="translate(0 5)" />
        <path data-rail-bed stroke={`url(#${id}-stone)`} strokeWidth="28" transform="translate(0 3)" />
        <path data-rail-bed stroke="#302833" strokeWidth="20" />
        <path data-rail-ties stroke={`url(#${id}-sleeper)`} strokeWidth="5" />
        <path data-rail-steel stroke="#301b15" strokeWidth="5" />
        <path data-rail-steel stroke="#e6b268" strokeWidth="2.5" />
        <path data-rail-steel stroke="#ffe1a7" strokeWidth=".7" transform="translate(0 -.5)" />
        <path ref={couplings} stroke="#b59766" strokeWidth="3.5" strokeLinecap="square" />
      </svg>
      <ol className={styles.route} role="list">
        {roundTimeline.map((milestone, index) => <RailwayStation key={milestone.id} milestone={milestone} index={index} now={now} />)}
      </ol>
      <div className={styles.cart} data-rail-car="lead" aria-hidden="true">
        <img src={assets + "minecart.webp"} alt="" width={123} height={122} decoding="async" />
      </div>
      {[1, 2].map(car => <div className={styles.cart} data-rail-car="cargo" key={car} aria-hidden="true">
        <div className={styles.cargo}>
          <img src="/hotbar/chest.png" alt="" width={16} height={16} />
        </div>
        <img className={styles.carriage} src={assets + "minecart.webp"} alt="" width={123} height={122} decoding="async" />
      </div>)}
    </div>
    </div>
    </div>
  </section>;
}
