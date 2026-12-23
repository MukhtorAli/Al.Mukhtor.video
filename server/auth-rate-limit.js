const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const MAX_TRACKED_KEYS = 10_000;

export function createAuthRateLimiter({
  windowMs = WINDOW_MS,
  maxAttempts = MAX_ATTEMPTS,
  maxTrackedKeys = MAX_TRACKED_KEYS,
  now = () => Date.now()
} = {}) {
  const attempts = new Map();

  return {
    isLimited(key) {
      const currentTime = now();
      const recent = (attempts.get(key) || []).filter((time) => currentTime - time < windowMs);
      if (recent.length >= maxAttempts) {
        attempts.set(key, recent);
        return true;
      }

      // Bound memory use if requests arrive from many distinct addresses.
      if (!attempts.has(key) && attempts.size >= maxTrackedKeys) {
        for (const [trackedKey, timestamps] of attempts) {
          if (!timestamps.some((time) => currentTime - time < windowMs)) attempts.delete(trackedKey);
        }
        if (attempts.size >= maxTrackedKeys) return true;
      }

      recent.push(currentTime);
      attempts.set(key, recent);
      return false;
    },
    clear() {
      attempts.clear();
    }
  };
}
