// A token bucket per key (IP or route+IP): steady drain, small bursts
// allowed. PLAN.md 6.5: limits are on the server, 429 with Retry-After.

const buckets = new Map<string, { tokens: number; last: number }>();

/** Drain one token; true when allowed. Sweep keeps the map small. */
export function takeToken(key: string, ratePerMin: number, burst = ratePerMin): boolean {
  const now = Date.now();
  if (buckets.size > 10_000) sweep(now);
  let b = buckets.get(key);
  if (!b) {
    b = { tokens: burst, last: now };
    buckets.set(key, b);
  }
  const refill = ((now - b.last) / 60_000) * ratePerMin;
  b.tokens = Math.min(burst, b.tokens + refill);
  b.last = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

function sweep(now: number): void {
  // An idle bucket older than an hour can barely refill; drop it.
  for (const [key, b] of buckets) {
    if (now - b.last > 3_600_000) buckets.delete(key);
  }
}

/** Seconds until the bucket holds a token again (for Retry-After). */
export function retryAfter(key: string, ratePerMin: number): number {
  const b = buckets.get(key);
  if (!b) return 1;
  return Math.max(1, Math.ceil((1 - b.tokens) * 60 / ratePerMin));
}
