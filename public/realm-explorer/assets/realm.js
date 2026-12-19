let publishedProblems = {};
let refreshProblem;
window.addEventListener("message", event => {
  if (event.origin !== location.origin || event.source !== parent || event.data?.type !== "realm-problems") return;
  publishedProblems = event.data.problems ?? {};
  refreshProblem?.();
});

const main = document.querySelector(".realm-main");
const get = id => document.getElementById(id);
const dialog = get("realm-dialog");

function realmArtwork(id, mobile = false) {
  return `assets/${id}-${mobile ? "mobile" : "optimized"}.webp`;
}

function reportRealmHeight() {
  if (main.dataset.layout && !dialog.open) {
    parent.postMessage({ type: "realm-height", height: main.offsetHeight }, location.origin);
  }
}

new ResizeObserver(reportRealmHeight).observe(main);
window.addEventListener("load", reportRealmHeight);

(async () => {
  const realms = await (await fetch("assets/realms.json")).json();
  const root = document.querySelector(".realm-explorer");
  const shell = dialog.querySelector(".detail-shell");
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const desktopQuery = (() => {
    try { return parent.matchMedia("(min-width: 1024px)"); }
    catch { return matchMedia("(min-width: 1024px)"); }
  })();
  let current = 0, opener = null, opening = false, closing = false, selected = null;
  let pendingSelection = null;
  let carousel, layoutEvents, openingTimer, detailAnimation, entryAnimation, landmark;
  let buttons = [], zones = [];
  const prefetched = new Map();
  const find = id => realms.findIndex(realm => realm.id === id);

  function highlight(id) {
    if (id && !prefetched.has(id)) {
      const image = new Image();
      image.src = realmArtwork(id);
      prefetched.set(id, image);
    }
    for (const node of [...buttons, ...zones]) {
      node.classList.toggle("active", (node.dataset.realm || node.dataset.zone) === id);
    }
  }

  function mountLayout() {
    const layout = desktopQuery.matches ? "desktop" : "mobile";
    if (dialog.open || opening || main.dataset.layout === layout) return;
    const index = carousel?.active ?? current;
    layoutEvents?.abort();
    layoutEvents = new AbortController();
    const { signal } = layoutEvents;
    main.dataset.layout = layout;
    get("close-realm").textContent = layout === "mobile" ? "\u2190 Back to Realms" : "\u2190 Back to world";
    if (layout === "mobile") {
      buttons = [];
      zones = [];
      carousel = createRealmCarousel(main, realms, open, reduce, index, signal);
    } else {
      carousel = null;
      main.replaceChildren(get("desktop-realms").content.cloneNode(true));
      buttons = [...main.querySelectorAll("[data-realm]")];
      zones = [...main.querySelectorAll("[data-zone]")];
      for (const zone of zones) {
        const id = zone.dataset.zone;
        zone.style.setProperty("--accent", realms[find(id)].accent);
        zone.addEventListener("pointerenter", () => highlight(id), { signal });
        zone.addEventListener("pointerleave", () => highlight(null), { signal });
        zone.addEventListener("click", event => {
          const button = buttons.find(button => button.dataset.realm === id);
          open(find(id), button, event.detail ? { x: event.clientX, y: event.clientY } : undefined);
        }, { signal });
      }
      for (const button of buttons) {
        const id = button.dataset.realm;
        button.setAttribute("aria-label", "Explore " + realms[find(id)].name);
        button.setAttribute("aria-haspopup", "dialog");
        button.addEventListener("pointerenter", () => highlight(id), { signal });
        button.addEventListener("pointerleave", () => highlight(null), { signal });
        button.addEventListener("focus", () => highlight(id), { signal });
        button.addEventListener("blur", () => highlight(null), { signal });
        button.addEventListener("click", () => open(find(id), button), { signal });
      }
    }
    document.dispatchEvent(new Event("realm-layout"));
    reportRealmHeight();
  }

  refreshProblem = () => {
    const section = get("detail-problem");
    const statement = publishedProblems[realms[current].name];
    section.hidden = typeof statement !== "string" || !statement;
    section.querySelector("p").textContent = section.hidden ? "" : statement;
  };

  function render(index, animate = false) {
    current = (index + realms.length) % realms.length;
    const realm = realms[current];
    dialog.style.setProperty("--accent", realm.accent);
    get("detail-index").textContent = `DISTRICT ${String(current + 1).padStart(2, "0")} / ${String(realms.length).padStart(2, "0")}`;
    get("detail-image").src = realmArtwork(realm.id, main.dataset.layout === "mobile");
    get("detail-image").alt = `Cinematic Minecraft landscape of ${realm.realm}, with characters and themed buildings`;
    get("detail-realm").textContent = realm.realm.toUpperCase();
    get("detail-kicker").textContent = realm.realm.toUpperCase();
    get("detail-title").textContent = realm.name;
    get("detail-description").textContent = realm.desc;
    refreshProblem();
    get("detail-topics").replaceChildren(...realm.topics.map(topic => {
      const item = document.createElement("li");
      item.textContent = topic;
      return item;
    }));
    get("selection-status").textContent = selected === realm.id ? "Track selected." : "";
    get("select-track").firstChild.textContent = selected === realm.id ? "Track selected " : "Select this track ";
    for (const [i, button] of [...get("detail-dots").children].entries()) {
      button.setAttribute("aria-current", String(i === current));
    }
    detailAnimation?.cancel();
    if (animate && !reduce()) detailAnimation = shell.querySelector(".detail-grid").animate(
      [{ opacity: .72 }, { opacity: 1 }], { duration: 150, easing: "ease-out" }
    );
    dialog.scrollTop = 0;
  }

  function open(index, button, point) {
    if (opening || closing || dialog.open || index < 0) return;
    opening = true;
    opener = button;
    landmark = null;
    if (main.dataset.layout === "desktop" && !reduce() && button) {
      const pin = button.getBoundingClientRect();
      // Expanding the iframe moves its origin. Keep the landmark in viewport coordinates.
      const frame = window.frameElement?.getBoundingClientRect();
      landmark = {
        x: (point?.x ?? pin.left + pin.width / 2) + (frame?.left ?? 0),
        y: (point?.y ?? pin.top + pin.height / 2) + (frame?.top ?? 0),
      };
    }
    render(index);
    if (parent === window) return showDetails();
    parent.postMessage({ type: "realm-dialog", open: true }, location.origin);
    openingTimer = setTimeout(showDetails, 120);
  }

  function showDetails() {
    if (!opening) return;
    clearTimeout(openingTimer);
    opening = false;
    document.body.classList.add("realm-modal-open");
    const animateFromLandmark = landmark && !reduce();
    dialog.classList.toggle("landmark-entry", Boolean(animateFromLandmark));
    dialog.showModal();
    if (animateFromLandmark) {
      dialog.style.transformOrigin = landmarkOrigin();
      entryAnimation = dialog.animate([
        { transform: "scale(.86)", opacity: .25 },
        { transform: "scale(1)", opacity: 1 },
      ], { duration: 275, easing: "cubic-bezier(.2,.75,.25,1)" });
    }
    get("close-realm").focus({ preventScroll: true });
  }

  window.addEventListener("message", event => {
    if (event.source === parent && event.origin === location.origin && event.data?.type === "realm-dialog-ready") showDetails();
  });

  function landmarkOrigin() {
    const frame = window.frameElement?.getBoundingClientRect();
    const panel = dialog.getBoundingClientRect();
    return `${landmark.x - (frame?.left ?? 0) - panel.left}px ${landmark.y - (frame?.top ?? 0) - panel.top}px`;
  }

  function close() {
    if (closing || !dialog.open) return;
    closing = true;
    function finishClose() {
      dialog.close();
      parent.postMessage({ type: "realm-dialog", open: false }, location.origin);
      dialog.classList.remove("closing", "landmark-entry");
      dialog.style.removeProperty("transform-origin");
      document.body.classList.remove("realm-modal-open");
      closing = false;
      highlight(null);
      mountLayout();
      reportRealmHeight();
      if (pendingSelection !== null) {
        parent.postMessage({ type: "realm-selection", index: pendingSelection }, location.origin);
        pendingSelection = null;
      } else {
        opener?.focus({ preventScroll: true });
      }
    }
    const returnToLandmark = dialog.classList.contains("landmark-entry") && !reduce();
    const { transform, opacity } = returnToLandmark ? getComputedStyle(dialog) : {};
    entryAnimation?.cancel();
    entryAnimation = undefined;
    if (returnToLandmark) dialog.style.transformOrigin = landmarkOrigin();
    dialog.classList.add("closing");
    if (returnToLandmark) {
      const exit = dialog.animate([
        { transform, opacity },
        { transform: "scale(.86)", opacity: 0 },
      ], { duration: 240, easing: "cubic-bezier(.4,0,.7,1)", fill: "forwards" });
      void exit.finished.then(() => { finishClose(); exit.cancel(); }, finishClose);
      return;
    }
    setTimeout(finishClose, reduce() ? 0 : 140);
  }

  for (const [index, realm] of realms.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", "Explore " + realm.name);
    button.addEventListener("click", () => render(index, true));
    get("detail-dots").append(button);
  }
  get("close-realm").addEventListener("click", close);
  get("close-x").addEventListener("click", close);
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  });
  dialog.addEventListener("keydown", event => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    render(current + (event.key === "ArrowRight" ? 1 : -1), true);
  });
  get("prev-realm").addEventListener("click", () => render(current - 1, true));
  get("next-realm").addEventListener("click", () => render(current + 1, true));
  get("select-track").addEventListener("click", () => {
    selected = realms[current].id;
    pendingSelection = current;
    close();
    render(current);
    root.dispatchEvent(new CustomEvent("realm:select", { bubbles: true, detail: { id: selected, name: realms[current].name } }));
  });
  desktopQuery.addEventListener("change", mountLayout);
  mountLayout();
})();
