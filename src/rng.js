// Deterministic randomness.
//
// Every placement and every timer in the city derives from a fixed seed. Without
// this the skyline reshuffles on each reload and the place stops feeling like a
// place -- you can never learn "the lamp outside the shop flickers", because it
// is a different lamp every visit.
//
// The unit of identity is a tuple: (seed, layer, tile index, rect index). Two
// tiles using the same art variant therefore light up completely differently,
// which is what stops a repeated tile reading as a repeat.

/** FNV-1a over the string form of each part, with a separator between them. */
export function hash32(...parts) {
  let h = 2166136261 >>> 0;
  for (const p of parts) {
    const s = String(p);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= 0x2f;                       // separator, so ('ab','c') != ('a','bc')
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32 — small, fast, good enough for placement and jitter. */
export function mulberry32(a) {
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stream keyed by identity: rngFor(SEED, 'near', 12, 3). */
export function rngFor(...parts) {
  return mulberry32(hash32(...parts));
}

/** Uniform in [lo, hi). */
export function range(rand, lo, hi) {
  return lo + rand() * (hi - lo);
}

/** Positive modulo — tile indices go negative when you walk left of the origin. */
export function mod(n, m) {
  return ((n % m) + m) % m;
}
