// Other people on the pavement.
//
// Mechanically these are cars with a walk cycle: spawn off-screen, cross, leave.
// What makes them read as people rather than as moving sprites is the variation
// -- each one has its own speed, its own starting phase in the walk cycle, and
// its own distance back from the kerb -- and the fact that there are usually
// only two or three of them. A crowd would be a different city.
//
// Until there is dedicated pedestrian art they borrow the player's sheet, tinted
// and darkened so the street is not full of identical copies of him. Dropping
// `assets/pedestrians.png` in place (same row layout) switches them over with no
// code change.

import { FRAMES } from './frames.js';

// Extra people, each with their own sheet and their own frame table. Loading is
// optional and failure is silent -- a sheet that has not been generated simply
// is not in the cast, and the player's tinted walk cycle stands in for it.
//
// Every one of these goes through the same tools/extract_frames.py as the main
// character, so a new person is two commands and a line in this list rather
// than any new code:
//
//   python3 tools/conform.py raw/<name>.png
//   python3 tools/extract_frames.py --sheet assets/<name>.png \
//           --out src/<name>_frames.js --rows idle:4,walk:6,run:6,jump:4,interact:2
// `speed` scales this person's walking pace. It also scales their animation,
// because the walk cycle is distance-driven -- an old man moving at 0.6 does
// not take the same steps more slowly, he takes fewer of them over the same
// ground, which is the difference between slow walking and slow motion.
const CAST = [
  { name: 'woman',     frames: './woman_frames.js',     image: 'woman.png' },
  { name: 'oldman',    frames: './oldman_frames.js',    image: 'oldman.png',    speed: 0.58 },
  { name: 'dogwalker', frames: './dogwalker_frames.js', image: 'dogwalker.png', speed: 0.86 },
];

/** The sheets the cast needs, so the loader and the cast cannot disagree. */
export const CAST_IMAGES = CAST.map(c => c.image);

let PED_FRAMES = null;
const LOADED = [];

export async function loadPedFrames() {
  try { PED_FRAMES = (await import('./ped_frames.js')).FRAMES; }
  catch { PED_FRAMES = null; }
  LOADED.length = 0;
  for (const c of CAST) {
    try { LOADED.push({ ...c, walk: (await import(c.frames)).FRAMES.walk }); }
    catch { /* not generated yet */ }
  }
}
import { Animator } from './anim.js';
import { rngFor, range } from './rng.js';
import { VIEW_W, GROUND_Y } from './layers.js';

export const PED_INTERVAL = [3.5, 11];  // seconds between arrivals
const PED_MAX = 8;                     // on screen at once
const PED_SPEED = [17, 27];            // px/s. The player walks at 31.

// How far back from the kerb someone is walking.
//
// Nudging a sprite up a pixel and drawing it first is the cheapest depth cue
// available at this resolution -- there is no room to scale a 30px figure down
// convincingly. But a lift only reads as depth if something on the ground
// accounts for it. Without a shadow it reads as floating, which is exactly what
// three pixels of unexplained lift on a 30px character looks like.
//
// So the range is smaller now, and every pedestrian gets a grounding shadow at
// their own feet -- the same thing that makes the player look planted.
const PED_DEPTH = [0, -1, -2];

// Tints for the stand-in sheet.
//
// The first attempt darkened them, on the reasoning that background figures
// should not compete with the player. That was wrong twice over: it crushed a
// 30px figure to within a few points of the wall behind it -- #2e233b against a
// #282246 facade -- so they were on screen and drawing correctly and still
// effectively invisible. And it is the wrong lever anyway: a pedestrian recedes
// because it is smaller, further back and unlit, not because it is dark.
//
// So these SHIFT HUE at low alpha rather than crushing value. Each person keeps
// the sheet's own light-and-shade, which is what makes a silhouette legible,
// and just reads as wearing a different coat.
const TINTS = [
  { rgb: '#4a3060', alpha: 0.34 },   // mauve
  { rgb: '#2e4a5a', alpha: 0.34 },   // cold blue-grey
  { rgb: '#5a4a3a', alpha: 0.30 },   // warm brown
];

export class Pedestrians {
  constructor(images, seed) {
    this.seed = seed;
    this.list = [];
    this.n = 0;
    // Dedicated art if it exists, the player's sheet if not.
    this.sheet = images['pedestrians.png'] || images['main_character.png'];
    this.borrowed = !images['pedestrians.png'];
    const tinted = this.borrowed ? TINTS.map(t => this.tint(this.sheet, t)) : [this.sheet];
    const rows = PED_FRAMES
      ? Object.keys(PED_FRAMES).map(k => PED_FRAMES[k])
      : [FRAMES.walk];

    // The cast: one entry per person who can appear. The stand-ins are the
    // player's sheet worn in three colours; anyone with their own art appears
    // as themselves, untinted, because tinting real art would throw away the
    // very thing that makes them a different person.
    this.cast = [];
    for (const sheet of tinted) {
      for (const walk of rows) this.cast.push({ sheet, walk });
    }
    // Dedicated characters go through the same tinting as the stand-ins.
    //
    // Leaving them untinted was the earlier choice, on the reasoning that real
    // art should not be recoloured -- but it made them the only figures on the
    // street lit differently from everyone else, which read as a rendering
    // mistake rather than as variety. Everybody on this pavement is under the
    // same sky.
    for (const c of LOADED) {
      if (!images[c.image]) continue;
      for (const t of TINTS) {
        this.cast.push({
          sheet: this.tint(images[c.image], t),
          walk: c.walk,
          speed: c.speed || 1,
        });
      }
    }
    this.named = LOADED.filter(c => images[c.image]).map(c => c.name);
  }

  /** Pre-render a tinted copy once, rather than compositing every frame. */
  tint(img, { rgb, alpha }) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    x.globalCompositeOperation = 'source-atop';   // only where the sprite is
    x.globalAlpha = alpha;
    x.fillStyle = rgb;
    x.fillRect(0, 0, img.width, img.height);
    return c;
  }

  spawn(cam) {
    if (this.list.length >= PED_MAX) return;
    const rand = rngFor(this.seed, 'ped', this.n++);
    const dir = rand() < 0.5 ? 1 : -1;
    const chosen = this.cast[(rand() * this.cast.length) | 0];
    const anim = new Animator();
    anim.play('walk');
    // A random starting phase, so two people who arrive together are not in
    // step with each other. Marching is the single biggest giveaway.
    anim.phase = rand();
    this.list.push({
      dir, anim,
      x: dir > 0 ? cam - 20 : cam + VIEW_W + 20,
      v: dir * range(rand, PED_SPEED[0], PED_SPEED[1]) * (chosen.speed || 1),
      depth: PED_DEPTH[(rand() * PED_DEPTH.length) | 0],
      ...chosen,
    });
  }

  update(dt, cam) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      const dx = p.v * dt;
      p.x += dx;
      p.anim.update(dt, dx);
      const sx = p.x - cam;
      if (sx < -40 || sx > VIEW_W + 40) this.list.splice(i, 1);
    }
  }

  draw(ctx, cam) {
    // Furthest back first, so someone nearer the kerb passes in front.
    for (const p of [...this.list].sort((a, b) => a.depth - b.depth)) {
      // The Animator indexes the player's clips; take its position in the cycle
      // and read it against this person's own row.
      const f = p.walk[p.anim.index % p.walk.length];
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      // The +1 on a mirrored sprite: a pixel covers [x, x+1), so mirroring about
      // a point lands anchor+k on anchor-k-1 and shifts the figure one pixel
      // left the instant it turns. Same correction as the player.
      ctx.translate(Math.round(p.x - cam) + (p.dir < 0 ? 1 : 0),
                    GROUND_Y + p.depth);
      ctx.scale(p.dir, 1);
      ctx.drawImage(p.sheet, f.x, f.y, f.w, f.h,
                    -Math.round(f.ax), -Math.round(f.ay), f.w, f.h);
      ctx.restore();
    }
  }

  get count() { return this.list.length; }
}
