function createRealmCarousel(main, realms, openRealm, reduceMotion, initialIndex, signal) {
  main.innerHTML = `
    <header class="mobile-realm-intro">
      <p class="eyebrow"><span></span> THE WORLD IS YOURS TO BUILD</p>
      <h1 data-pixel>Explore the realms</h1>
      <p>Five districts. Choose your adventure.</p>
    </header>
    <div class="realm-carousel" role="region" aria-roledescription="carousel" aria-label="Hackathon realms">
      <div class="realm-swipe-track" tabindex="0" aria-label="Realm panels" aria-describedby="realm-swipe-hint"></div>
      <div class="realm-swipe-controls" role="group" aria-label="Realm navigation">
        <button class="realm-swipe-arrow" type="button" aria-label="Previous realm">&larr;</button>
        <div class="realm-swipe-pages"></div>
        <button class="realm-swipe-arrow" type="button" aria-label="Next realm">&rarr;</button>
      </div>
      <p class="realm-swipe-hint" id="realm-swipe-hint">Swipe to explore the realms</p>
    </div>`;
  const track = main.querySelector(".realm-swipe-track");
  const pagination = main.querySelector(".realm-swipe-pages");
  const [previous, next] = main.querySelectorAll(".realm-swipe-arrow");
  const cards = [], pages = [], images = [];
  let active = initialIndex;
  let frame = 0;

  realms.forEach((realm, index) => {
    const card = document.createElement("article");
    card.className = "realm-slide";
    card.style.setProperty("--accent", realm.accent);
    card.setAttribute("aria-roledescription", "slide");
    card.setAttribute("aria-label", `${index + 1} of ${realms.length}: ${realm.name}`);
    card.innerHTML = `
      <button class="realm-slide-art" type="button" aria-haspopup="dialog">
        <img alt="" width="1254" height="1254">
      </button>
      <div class="realm-slide-copy">
        <p class="realm-slide-number"></p>
        <h2></h2>
        <p class="realm-slide-description"></p>
        <button class="realm-slide-enter" type="button" aria-haspopup="dialog">Enter Realm</button>
      </div>`;
    const artwork = card.querySelector(".realm-slide-art");
    const enter = card.querySelector(".realm-slide-enter");
    const image = artwork.querySelector("img");
    image.fetchPriority = index === initialIndex ? "high" : "auto";
    image.decoding = "async";
    images.push(image);
    artwork.setAttribute("aria-label", `Explore ${realm.name}`);
    enter.setAttribute("aria-label", `Enter Realm: ${realm.name}`);
    card.querySelector(".realm-slide-number").textContent = [index + 1, realms.length]
      .map(number => String(number).padStart(2, "0")).join(" / ");
    card.querySelector("h2").textContent = realm.name;
    card.querySelector(".realm-slide-description").textContent = realm.desc.split(/(?<=\.)\s+/, 2).join(" ");
    for (const button of [artwork, enter]) {
      button.addEventListener("click", () => {
        goTo(index, "instant");
        openRealm(index, button);
      }, { signal });
    }
    track.append(card);
    cards.push(card);

    const page = document.createElement("button");
    page.type = "button";
    page.setAttribute("aria-label", `Show ${realm.name}`);
    page.style.setProperty("--accent", realm.accent);
    page.addEventListener("click", () => goTo(index), { signal });
    pagination.append(page);
    pages.push(page);
  });

  function loadArtwork(index) {
    const image = images[index];
    if (!image.hasAttribute("src")) image.src = realmArtwork(realms[index].id, true);
  }

  function setActive(index) {
    active = index;
    loadArtwork(index);
    pages.forEach((page, i) => {
      if (i === index) page.setAttribute("aria-current", "true");
      else page.removeAttribute("aria-current");
    });
    previous.disabled = index === 0;
    next.disabled = index === cards.length - 1;
  }

  function leftFor(card) {
    return card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2;
  }

  function goTo(index, behavior = reduceMotion() ? "instant" : "smooth") {
    const nextIndex = Math.max(0, Math.min(cards.length - 1, index));
    loadArtwork(nextIndex);
    track.scrollTo({ left: leftFor(cards[nextIndex]), behavior });
    if (behavior === "instant") setActive(nextIndex);
  }

  function updateActive() {
    frame = 0;
    let closest = active;
    let distance = Infinity;
    cards.forEach((card, i) => {
      const offset = Math.abs(leftFor(card) - track.scrollLeft);
      if (offset < distance) {
        closest = i;
        distance = offset;
      }
    });
    if (active !== closest) setActive(closest);
  }

  track.addEventListener("scroll", () => {
    if (!frame) frame = requestAnimationFrame(updateActive);
  }, { passive: true, signal });
  signal.addEventListener("abort", () => cancelAnimationFrame(frame), { once: true });
  previous.addEventListener("click", () => goTo(active - 1), { signal });
  next.addEventListener("click", () => goTo(active + 1), { signal });
  track.addEventListener("keydown", event => {
    const destinations = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: cards.length - 1 };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    goTo(destinations[event.key]);
  }, { signal });
  goTo(initialIndex, "instant");
  return { get active() { return active; }, goTo };
}
