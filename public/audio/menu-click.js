// Native click events cover pointer taps and keyboard activation without sounding on scroll.
(() => {
  const sound = new Audio("/audio/menu-click.wav");
  sound.preload = "auto";
  sound.volume = 0.42;
  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(".enrollment-form") &&
        event.target.closest("input, select, textarea, option, label, [contenteditable=true]")) return;
    const label = event.target instanceof Element && event.target.closest("label");
    // A label forwards a second click to its associated control.
    if (label && label.control && !label.control.contains(event.target)) return;
    sound.currentTime = 0;
    void sound.play().catch(() => {});
  }, true);
})();
