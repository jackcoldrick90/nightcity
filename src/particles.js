// Particles, ported from interactivecv's game.js helpers and rescaled for a
// 320px-wide world (everything there was sized against an 1824px viewport, so
// the numbers come down by roughly 12x).
//
// Each particle carries its own parallax factor `f`, because the same system
// serves both footstep dust on the street plane (f=1) and dust drifting through
// the foreground layer (f=1.35).

const P = [];

/**
 * The general emitter.
 *
 * `g` is this particle's own gravity: dust falls, steam rises. `grow` widens it
 * over its life, which is most of what separates a plume of steam from a speck
 * of grit. `wind` is how much the global wind pushes it -- steam is at the mercy
 * of it, footstep grit barely notices.
 */
export function emit(o) {
  P.push({
    x: o.x, y: o.y, vx: o.vx, vy: o.vy,
    life: o.life, max: o.life,
    size: o.size, alpha: o.alpha,
    colour: o.colour || '#3a3158',
    f: o.f === undefined ? 1 : o.f,
    g: o.g === undefined ? 26 : o.g,
    grow: o.grow || 0,
    wind: o.wind || 0,
    drag: o.drag === undefined ? 1.6 : o.drag,
    // Litter skitters along the pavement rather than falling through it, so
    // some particles need a floor to bounce off.
    floor: o.floor,
    bounce: o.bounce === undefined ? 0.4 : o.bounce,
  });
}

export function puff(x, y, vx, vy, life, size, alpha, colour = '#3a3158', f = 1) {
  emit({ x, y, vx, vy, life, size, alpha, colour, f });
}

/** Kicked backwards from the foot that just landed. */
export function footDust(x, y, facing, strength) {
  const n = 1 + (strength > 0.6 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    puff(x - facing * (1 + Math.random() * 2), y - Math.random(),
         -facing * (4 + Math.random() * 10), -(3 + Math.random() * 6),
         0.3 + Math.random() * 0.2, 1, 0.30 * strength);
  }
}

/** Ring of dust on impact; more of it the harder the landing. */
export function landDust(x, y, strength) {
  const n = 2 + Math.round(strength * 4);
  for (let i = 0; i < n; i++) {
    const dir = i % 2 ? 1 : -1;
    puff(x + dir * Math.random() * 3, y,
         dir * (10 + Math.random() * 22), -(4 + Math.random() * 10),
         0.34 + Math.random() * 0.24, 1, 0.34 * (0.4 + strength));
  }
}

export function update(dt, wind = 0) {
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i];
    p.life -= dt;
    if (p.life <= 0) { P.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += p.g * dt;
    p.vx += wind * p.wind * dt;
    p.vx *= 1 - p.drag * dt;
    p.size += p.grow * dt;
    if (p.floor !== undefined && p.y > p.floor && p.vy > 0) {
      p.y = p.floor;
      p.vy = -p.vy * p.bounce;
      p.vx *= 0.75;                 // scuffs on landing
    }
  }
}

/** `lo`/`hi` bound the parallax factors drawn, so particles on the player's
 *  plane can go behind the foreground while foreground drift goes in front. */
export function draw(ctx, cam, lo = -Infinity, hi = Infinity) {
  ctx.save();
  for (const p of P) {
    if (p.f < lo || p.f > hi) continue;
    ctx.globalAlpha = p.alpha * Math.max(0, p.life / p.max);
    ctx.fillStyle = p.colour;
    // Round in screen space: a particle is one or two pixels, and letting it
    // land between them is the difference between grit and a grey smear.
    const sz = Math.max(1, Math.round(p.size));
    ctx.fillRect(Math.round(p.x - cam * p.f), Math.round(p.y), sz, sz);
  }
  ctx.restore();
}

export function count() { return P.length; }
export function clear() { P.length = 0; }
