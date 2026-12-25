export function publicSettingsCache<T>(load: () => Promise<T>, ttl = 60_000) {
  let current: { expires: number; value: Promise<T> } | undefined;
  return {
    read() {
      if (current && current.expires > Date.now()) return current.value;
      const entry = { expires: Date.now() + ttl, value: load() };
      current = entry;
      void entry.value.catch(() => {
        // During a provider outage, share the failure briefly instead of retrying on every page load.
        if (current === entry) entry.expires = Math.min(entry.expires, Date.now() + 5000);
      });
      return entry.value;
    },
    invalidate() { current = undefined; },
  };
}
