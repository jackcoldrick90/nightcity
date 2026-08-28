// The life system.
//
// The city is ~90% a still painting. Everything in this file is the other 10%:
// small, slow, randomly-timed changes layered on top. The two rules that keep
// it there:
//
//   1. Most lights never change. A window's on/off state is decided once from
//      the seed and then left alone; only a small LIVE fraction is wired to a
//      timer. With ~2300 windows in the mask, animating them all on a 20-90s
//      period would be forty changes a second -- which does not read as a
//      living city, it reads as static.
//   2. Everything is on an independent random phase. Anything synchronised
//      reads as a machine, and the eye finds it instantly.
//
// Glow is drawn here rather than painted into the art, which is why PROMPTS.md
// forbids baked haloes: a painted glow cannot dim, pulse or warm up as you
// approach it.

import { rngFor, range } from './rng.js';
import { LAYER_Y, VIEW_W, VIEW_H, VSHIFT, TILE_W, GROUND_Y, tileX, visibleTiles, variantAt } from './layers.js';
import * as particles from './particles.js';
import { text, textWidth } from './text.js';

// Master dial. Scales every event rate in the file; 0 freezes the city into
// the still painting it mostly already is. One number, so turning the ambience
// down is a tuning decision rather than a deletion.
export let AMBIENCE = 1.0;
export function setAmbience(v) { AMBIENCE = v; }

// Window behaviour, per layer. The two are not the same problem.
//
// The near facades are where the eye actually is. A window there is big enough
// that one switching registers, and close enough that the city feels inhabited
// or doesn't depending on it -- so more of them are lit, and far more of them
// are wired to a timer.
//
// The distant skyline is the opposite. At 0.35 parallax a 3x5 rectangle
// changing is barely perceptible, but there are 400+ per tile, so a generous
// live fraction there buys nothing visible and costs a great deal of the motion
// budget. It stays sparse and slow on purpose.
const WINDOWS = {
  near: { lit: 0.62, live: 0.12, period: [8, 40],  cool: 0.16 },
  mid:  { lit: 0.55, live: 0.03, period: [20, 90], cool: 0.12 },
};
const WIN_FALLBACK = WINDOWS.mid;

// People in the windows.
//
// Near facades only. A near window is 6-10px across, which is just enough for a
// two-pixel figure to move within and still read as a person; the distant
// skyline's windows are 3x5 and would only ever show a smudge.
//
// Rare on purpose. The point is that you notice ONE person standing at a window
// as you walk past, not that the whole street is populated -- a figure in every
// lit window would read as a pattern, which is the opposite of what makes it
// feel like somebody lives there.
const OCC_CHANCE = 0.16;        // of eligible lit windows
// A figure needs a head AND a torso to read as a person -- a single 2x4 block
// is just a dark bar in a window. Head plus torso is six pixels tall, so only
// the taller windows can hold one: 144 of the 468 near windows qualify, which
// is why the chance above is higher than it looks.
const OCC_MIN = [5, 7];
const OCC_W = 3;                // torso width; the head is narrower
const OCC_H = 6;                // head 2 + torso 4
const OCC_SPEED = [1.0, 2.2];   // px per second crossing the room
const OCC_PAUSE = [2.5, 9];     // seconds spent standing before moving again
const OCC_AWAY = [6, 20];       // seconds out of the room
const OCC_SMOKE = 0.3;          // chance a standing figure is having a cigarette
const OCC_PUFF = [1.6, 4.5];    // seconds between draws on it
const STAR_LIVE     = 0.25;
const STAR_TOP      = 3;      // topmost tile row a procedural star may occupy
// Aircraft warning lights. A slow red pulse on the tallest towers -- the most
// recognisable "tall building at night" signal there is, and one pixel each.
//
// It is also the only red in the game. The locked palette has none: measured
// across all the layer art, 99.6% of it is a single blue hue. A code-drawn
// colour does not have to be in the palette (nothing quantises against it), so
// this is a free way to widen a very narrow range.
const BEACON_PERIOD = [2.6, 4.4];
// Rooftop signs. Same flicker behaviour as the shopfront ones, but rarer and
// slower: these are landmarks on the skyline rather than street furniture, and
// at 0.35 parallax a busy one would draw the eye away from the street.
const ROOFSIGN_BUZZ = [9, 26];

// Rooftop word signs, on the plant boxes standing proud of the near roofs.
//
// The word is chosen to fit the box it stands on. The font is a fixed 8px
// monospace, so a word costs exactly 8px a letter and there is no smaller size
// to fall back to -- which means most boxes can only carry three letters, and
// the widest can carry five. Picking the word from the box rather than the box
// from the word is what lets every one of them have a sign.
//
// A little overhang is allowed. A rooftop sign standing on a frame wider than
// its base is entirely normal, and without it two thirds of the boxes would be
// too narrow for any word at all.
// Every one of these is a building sign; what differs is where that kind of
// business tends to put it. A hotel's name goes up on the roof where it can be
// seen from streets away; a cafe's goes on the fascia over its own door. But
// neither is a rule -- there are rooftop cafes and banks with their name across
// the parapet -- so each word carries a probability rather than a category, and
// placement is drawn against it.
//
// `roof` is the chance this word wants a parapet. A roof slot weights each
// candidate by it; a fascia slot weights by its inverse.
const SIGN_WORDS = [
  { word: 'HOTEL', roof: 0.85 },
  { word: 'MOTEL', roof: 0.85 },
  { word: 'TOWER', roof: 0.95 },
  { word: 'PLAZA', roof: 0.90 },
  { word: 'LOFTS', roof: 0.90 },
  { word: 'INN',   roof: 0.50 },
  { word: 'BANK',  roof: 0.35 },
  { word: 'DINER', roof: 0.30 },
  { word: 'CAFE',  roof: 0.15 },
  { word: 'BAR',   roof: 0.10 },
  { word: 'BOOKS', roof: 0.05 },
  { word: 'PIZZA', roof: 0.05 },
  { word: 'DELI',  roof: 0.05 },
];

/** Weighted pick from the words that fit, biased toward or away from roofs. */
function pickWord(rand, room, wantRoof) {
  const fits = SIGN_WORDS.filter(w => textWidth(w.word) <= room);
  const weights = fits.map(w => (wantRoof ? w.roof : 1 - w.roof));
  const total = weights.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let t = rand() * total;
  for (let i = 0; i < fits.length; i++) {
    t -= weights[i];
    if (t <= 0) return fits[i].word;
  }
  return fits[fits.length - 1].word;
}

const ROOFWORD_OVERHANG = 1.8;
const ROOFWORD_COLOUR = ['#ff5fa2', '#4fe3ff', '#ffb54a'];
const ROOFWORD_BUZZ = [7, 22];
const STAR_PERIOD   = [1.2, 5.0];
const LAMP_FLICKER  = [8, 40];
// Street lamps stand on the player's own plane rather than being read out of the
// facade art. The facades do have lamp posts painted into them, but they are
// drawn touching the buildings, so nothing reliably separates a post from the
// wall behind it -- and a light that cannot be found cannot be lit. As sprites
// they are also in the right place: on the pavement, so the pool of light lands
// at the character's feet as he walks under it.
const LAMP_SPACING = 170;
const LAMP_JITTER = 40;

// Neon signs live on the NEAR layer, mounted on the facades.
//
// The first attempt put them on the street plane with the lamps, which was
// wrong in a way that only shows once you walk: a sign at parallax 1.0 slides
// across a wall at parallax 0.65, so it drifts over the building it is supposed
// to be fixed to, and wherever it lined up with a lamp post it looked bolted to
// it. A sign has to share parallax with the wall it hangs on.
//
// So they are per-tile, like windows: placed once from the seed, checked
// against that tile's window rects so a sign never lands across a window, and
// drawn with the layer they belong to.
const NEON_CHANCE = 0.75;      // of near tiles carrying a sign
// Tile rows for the sign. The shopfront band in this art starts around row 205,
// so this sits the sign just above it, where a shop sign actually goes -- rather
// than anywhere on the facade, which put them floating in the middle of walls.
const NEON_BAND = [172, 196];   // a little room for a taller sign
const NEON_BUZZ = [5, 16];     // seconds between flickers
const NEON_TRIES = 12;         // attempts to find a spot clear of windows

// The vehicles in service. Both lanes draw from the same two, because they are
// the same city -- what differs is scale, not model.
//
// A distant car is drawn at half size rather than being a separate smaller
// sprite. Halving the art would take a two-pixel headlight down to one and the
// light detection would start missing them; drawing the full sprite at an
// integer reduction keeps the source intact and stays on the pixel grid.
// Foreground planting. Sits on the same plane as the railing, drawn after it so
// it is the nearest thing in the frame, and standing on the bottom edge -- the
// lower part of each plant is off-screen, which is what makes it read as being
// right in front of the camera rather than across the road.
const FOLIAGE_SPACING = 190;
const FOLIAGE_JITTER = 110;
const FOLIAGE_SKIP = 0.35;      // gaps, so it is planting and not a hedge

// Wind.
//
// The sprite is redrawn as horizontal slices, each shifted further than the one
// below it, so the base stays planted and the crown travels. A canvas shear or
// rotation would be the obvious approach and the wrong one: both resample, and
// resampling is what this whole pipeline exists to avoid. Slices stay on the
// pixel grid.
//
// The shift is quadratic with height, which is roughly how a stem actually
// bends -- linear makes the whole plant lean like a signpost.
const WIND_SLICES = 8;
const WIND_BASE = 2.1;          // px of sway at the crown, always present
const WIND_GUST = 3.4;          // extra px at the peak of a gust
const WIND_SPEED = 0.7;         // radians/sec of the underlying breeze
const WIND_GUST_EVERY = [7, 20];
const WIND_GUST_FOR = [1.6, 3.4];
// How much each plant gives. Reeds whip, a bare tree barely moves.
// Measured at the first pass: a bare tree at 0.55 give and 1.1px of base wind
// bent its crown by about half a pixel, which rounds to nothing. The sway has to
// clear one whole pixel at the crown or it is not there at all.
const WIND_GIVE = [0.6, 1.0, 0.75, 1.3];

// Smog.
//
// Two parts. The first is a wash laid over each distant layer, heavier the
// further back it sits -- which is atmospheric perspective as much as it is
// haze. Measured before this existed, the layers ran far 33.7, mid 43.6, near
// 40.1: the FURTHEST layer was the darkest, which is backwards and why the
// skyline read as a flat wall rather than as distance.
//
// The second is a few slow bands drifting across at their own pace. A static
// wash alone reads as a filter over the picture; the drift is what makes it
// read as air with something in it.
const HAZE = { far: 0.30, mid: 0.16, near: 0.05 };
const HAZE_COLOUR = '#4a3060';        // the sky's own horizon glow
const HAZE_TOP = 40 + VSHIFT;         // view row the wash starts fading in from
// Banks of smog you can actually see, as opposed to the depth wash above.
//
// The wash is drawn per layer and is therefore painted over by whatever layer
// comes next -- only the slivers of sky between buildings ever showed it. These
// are drawn after everything they are meant to sit in front of instead.
//
// Two heights: one drifting across the rooftops, one low in the foreground. The
// foreground one moves faster, because it is nearer.
const SMOG = {
  sky:    { n: 7, y: [30 + VSHIFT, 120 + VSHIFT], h: [16, 44], drift: [1.2, 3.4], a: [0.16, 0.30] },
  ground: { n: 5, y: [136 + VSHIFT, 178 + VSHIFT], h: [12, 28], drift: [3.5, 8],  a: [0.14, 0.26] },
};
// Lighter than the sky it drifts over. At the first pass this was the sky's own
// horizon colour, which measured a lift of two luminance points out of 255 --
// present in the buffer, invisible to the eye. Smog is only smog if it is paler
// than what is behind it.
const SMOG_RGB = '122, 104, 150';

// Light reaching the ground.
//
// Measured before this existed, the bottom 30 rows of the frame -- pavement and
// road, 17% of the picture and the surface everything walks on -- contained
// ZERO pixels brighter than 90. Every light in the city was up in the air and
// none of it landed anywhere.
//
// Reflections are stretched vertically rather than mirrored: wet asphalt smears
// a light downwards, it does not copy it. The wobble is a slow sine per source,
// which is what stops a column of colour reading as a solid painted stripe.
const REFLECT_TOP = 160 + VSHIFT;  // the asphalt begins here
const REFLECT_BOTTOM = 180 + VSHIFT;
const REFLECT_ALPHA = 0.30;
const REFLECT_WOBBLE = 1.6;     // px of sideways sway
// A lit shop window is a lamp, and the pavement in front of it should read as
// lit. 0.34 lifted the mean by three points and produced no bright pixels at
// all -- measurable, invisible. glow() spreads its alpha across five falling
// steps, so the value here is a long way from the alpha that lands.
const SPILL_ALPHA = 0.75;

// Bloom around a lit window.
//
// A one-pixel bleed, not a radial glow. There are 734 lit windows on screen at
// a typical moment -- 528 of them on the distant skyline, averaging 12px each --
// and a five-step glow apiece would be 3,600 ellipse fills a frame and would
// turn the mid layer into a smear. At this resolution one pixel of halo IS
// bloom, and it costs one fillRect.
//
// Weaker on the distant layer: those windows are small, densely packed and
// already softened by the haze, so the same bleed there reads as fog rather
// than as light.
const BLOOM = { near: 0.30, mid: 0.16 };
const SHOP_SILL = 196;          // tile row below which a window is ground floor

const CARS = ['car_3.png', 'car_4.png'];
// Uncommon, but no longer rare -- at the old 1-in-6 of a much thinner stream
// you waited about three and a half minutes to see one, which is not presence.
const POLICE = 'car_5.png';
const POLICE_CHANCE = 1 / 5;
const POLICE_SPEED = 1.7;       // against ordinary near-lane traffic
const POLICE_FLASH = 0.13;      // seconds each side holds before swapping

// The bus. Optional, rare and slow -- it is eleven metres of vehicle and it
// should feel like it.
const BUS = 'car_6.png';
const BUS_CHANCE = 1 / 5;
const BUS_SPEED = 0.62;
// Stopping at the shelters.
//
// Up to now every system in this city has run beside the others without ever
// acknowledging them -- the traffic did not know the pavement existed. This is
// the first place two of them meet: the bus reads the same furniture placement
// that draws the shelters, and pulls in.
const BUS_STOP_CHANCE = 0.65;   // shelters it actually calls at
const BUS_BRAKE_FROM = 90;    // px out that it starts slowing
const BUS_CREEP = 3.5;        // px/s floor so the final pixels don't drag
const BUS_HOLD = [2.6, 6.0];    // seconds at the stop
const BUS_PULL_AWAY = 1.8;      // seconds back up to speed
const CAR_FAR_SCALE = 2;

const CAR_FAR       = [7, 18];
const CAR_NEAR      = [5, 14];
const DRIFT_PERIOD  = [3, 11];

// Steam from the vents and gratings in the pavement.
//
// Rising, spreading and at the mercy of the wind -- the three things that
// separate a plume from a speck of grit, and all three are now per-particle
// properties rather than hardcoded in the update loop.
//
// Placed like the lamps: seeded positions along the street, most slots empty.
// A vent on every corner would be a sewer, not a city.
const VENT_SPACING = 320;
const VENT_JITTER = 160;
const VENT_SKIP = 0.55;         // proportion of slots with no vent at all
const VENT_PUFF = [1.4, 4.2];   // seconds between releases
const VENT_RISE = [-14, -6];    // px/s upward
const VENT_LIFE = [2.6, 5.2];
// Paler and stronger than the first attempt, which measured a vent column as
// DARKER than a clear one -- 0.15 alpha of a colour barely lighter than the
// pavement is nothing at all. Steam has to be paler than what it drifts over,
// the same lesson the smog taught.
const C_STEAM = '#9d94c4';

// Drizzle.
//
// A fixed pool that wraps rather than particles that are born and die: rain is
// continuous and everywhere, so allocating and freeing a hundred objects a
// second to simulate something that never stops is pure waste. A drop that
// falls off the bottom is simply moved back to the top.
//
// Three depths. The near band is faster, longer and paler; the far band is
// slow, short and faint. That difference is the only thing making it read as
// volume rather than as a flat sheet of scratches.
const RAIN_BANDS = [
  { n: 26, speed: [150, 190], len: [3, 5], alpha: [0.30, 0.42], drift: 1.0, f: 1.30 },
  { n: 34, speed: [105, 140], len: [2, 4], alpha: [0.20, 0.30], drift: 0.7, f: 1.00 },
  { n: 40, speed: [70, 100],  len: [2, 3], alpha: [0.11, 0.19], drift: 0.45, f: 0.7 },
];
const RAIN_COLOUR = '#a9b6d8';

// Cloud along the very top of the sky.
//
// It lives in tile rows 0-56, which during play sit above the viewport and are
// never seen -- the game shows rows 76 to 256. The title screen looks 76 rows
// higher, so this is cloud that exists only there, which is why it can be much
// heavier than the drifting smog without weighing the game down.
//
// Denser and darker toward the top, thinning as it comes down, so it reads as
// weather pressing on the city rather than as a band laid across the picture.
const CLOUD_BANDS = [
  // Tile rows. The title screen sees 0-180 of these, so it gets the whole bank;
  // play sees 76-256, so it gets the thin trailing edge overhead. Extending the
  // stack down past row 76 is what puts cloud in the sky during the game rather
  // than only on the opening screen -- which matters now that it is raining and
  // an empty sky would be a contradiction.
  { y: -8, h: 34, a: 0.72, w: 320, drift: 0.4 },
  { y: 2,  h: 34, a: 0.64, w: 400, drift: 0.6 },
  { y: 14, h: 32, a: 0.54, w: 350, drift: 0.9 },
  { y: 26, h: 30, a: 0.44, w: 440, drift: 1.2 },
  { y: 38, h: 30, a: 0.35, w: 380, drift: 1.5 },
  { y: 52, h: 30, a: 0.28, w: 460, drift: 1.9 },
  { y: 68, h: 28, a: 0.21, w: 400, drift: 2.3 },
  { y: 84, h: 26, a: 0.15, w: 480, drift: 2.7 },
  { y: 100, h: 24, a: 0.10, w: 420, drift: 3.1 },
];
// Lighter than the sky it sits on, by a real margin.
//
// At rgb(38,40,78) the cloud was almost exactly the colour of the sky beneath it
// -- the top band is rgb(8,12,48) -- so even at 0.72 alpha it lifted the sky by
// 21 luminance points and read as nothing. Opacity cannot rescue a colour that
// close; this one lifts it by 58 at the same alpha.
//
// Cloud over a city at night is lit from below by the city's own glow, so
// something lighter than the sky is also the honest answer.
const CLOUD_RGB = '88, 90, 142';
const RAIN_SLANT = 2.4;         // px sideways per px of fall, at full wind
// Where each band's drops land. The eye tracks falling motion and expects it to
// stop somewhere; rain that passes through the pavement and vanishes off the
// bottom of the frame is the one thing on screen that openly admits none of
// this is solid.
const RAIN_LAND = [
  [172 + VSHIFT, 179 + VSHIFT],   // near band: the foreground kerb, at the camera
  [150 + VSHIFT, 152 + VSHIFT],   // mid band: the pavement the character walks on
  [158 + VSHIFT, 168 + VSHIFT],   // far band: out across the road
];
const SPLASH_CHANCE = 0.45;     // of landings; a drizzle does not need them all
const C_SPLASH = '#b9c4e0';

// Litter and leaves, blown along the pavement.
//
// The wind already bends the foliage and slants the rain; this is the only
// thing that connects it to the ground the character is walking on. Each piece
// bounces rather than settling, which is what makes it read as being pushed
// along rather than falling.
// It blows past on the FOREGROUND plane, in front of the railing.
//
// The first version put it on the pavement at parallax 1, which is where litter
// on a pavement belongs and is also directly behind the railing -- correct, and
// invisible. Litter right at the camera is just as plausible and is the version
// you can actually see; it also sweeps past faster, which suits something being
// blown along.
const LITTER_F = 1.35;
const LITTER_FLOOR = 176 + VSHIFT;
const LITTER_EVERY = [2.5, 8];
// Pigeons.
//
// Drawn rather than generated. At three or four pixels a bird has no detail to
// render -- a perched one is a blob with a head, and one in flight is the
// classic three-pixel chevron that flips between wings-up and wings-down. Art
// would give us nothing a fillRect cannot.
// Street furniture: a bus shelter and a bench, standing on the pavement.
//
// Rarer than lamps by a long way. A lamp every 170px is a street; a bus stop
// every 170px is a depot. These are landmarks you pass occasionally, which is
// also what makes them useful for orienting yourself on a road that repeats.
const FURN_SPACING = 620;
const FURN_JITTER = 220;
const FURN_SKIP = 0.25;

const PERCH_CHANCE = 0.30;      // of roof spots that actually hold a bird
const PERCH_FIDGET = [3, 14];   // seconds between shuffles
const PERCH_LEAVE = [25, 90];   // seconds before one takes off
// Every 22-70s meant a flock roughly once a minute, and a crossing lasts about
// eight seconds -- so the sky was empty around 85% of the time. Pigeons are not
// rare enough to be an event; they are part of the furniture.
const FLOCK_EVERY = [9, 26];    // seconds between flocks crossing the sky
// And a floor, because the interval above only gives an AVERAGE. Measured over
// five minutes it produced birds 66% of the time, which clears the target -- but
// with a worst gap of 12.3 seconds of empty sky, and a gap is what you actually
// notice. This caps the wait regardless of what the scheduler rolls.
const FLOCK_MAX_GAP = 5;
const FLOCK_SIZE = [3, 7];
const FLOCK_SPEED = [26, 46];
const FLOCK_FLAP = [0.10, 0.19];
// Dark enough to be a silhouette against everything it crosses.
//
// The background between rows 10 and 70 measures 40 to 75 luminance -- cloud and
// haze have lifted the sky a long way since this palette was set. A bird at 30
// read as a dark speck against the sky and vanished entirely against the lit
// buildings. At 10 it is a silhouette against both, which is what a bird
// against a night sky actually is.
const C_BIRD = '#0a0818';

const LITTER_COLOURS = ['#9d94c4', '#8f86b8', '#6b6390', '#a9b6d8'];
export let RAINING = true;
export function setRain(v) { RAINING = v; }
const MAX_EVENTS    = 12;     // concurrent non-ambient effects; a hard ceiling

const C = {
  winWarm:  '#ffd98a',
  winCool:  '#8ad4ff',
  winFar:   '#c9a86e',        // dimmer: distance eats saturation before value
  lamp:     '#ffb54a',
  star:     '#e8f0ff',
  neonA:    '#ff5fa2',
  neonB:    '#4fe3ff',
  dust:     '#3a3158',
  beacon:   '#ff4d4d',
  occupant: '#16112e',
};

/** Timers of the form "every min..max seconds, do this". */
class Scheduler {
  constructor() { this.timers = []; }
  every(min, max, fire, rand = Math.random) {
    const t = { min, max, fire, rand, next: min + rand() * (max - min) };
    this.timers.push(t);
    return t;
  }
  update(dt) {
    for (const t of this.timers) {
      t.next -= dt * AMBIENCE;
      if (t.next <= 0) {
        t.fire();
        t.next = t.min + t.rand() * (t.max - t.min);
      }
    }
  }
}

/** Stepped additive glow. Concentric rings, not a smooth gradient: banding is
 *  the pixel-art idiom, and it costs a fraction of a radial gradient per lamp.
 *
 *  Five steps rather than three. Three left a hard circular edge on the outer
 *  ring, which read as a disc sitting on the picture rather than as light
 *  falling off -- the outermost step has to be faint enough to disappear into
 *  the background it is added to. */
// Sign glows sit well above 1.0 on purpose. glow() spreads whatever it is given
// across five falling steps, so the number here is not an opacity -- it is a
// budget shared out, and a value under 1 lands as barely anything. The same
// mistake made the shopfront spill invisible at 0.34.
const GLOW_STEPS = 5;
function glow(ctx, cx, cy, r, colour, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = colour;
  for (let k = GLOW_STEPS; k >= 1; k--) {
    // Quadratic falloff: light does not fade linearly, and a linear ramp is
    // exactly what makes the outer edge visible.
    const t = k / GLOW_STEPS;
    ctx.globalAlpha = alpha * 0.30 * (1 - t) * (1 - t) + alpha * 0.02;
    ctx.beginPath();
    ctx.ellipse(Math.round(cx), Math.round(cy), r * t, r * t, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export class Ambience {
  constructor(lights, images, seed, onCar = null) {
    // Called when a car spawns, so sound can be triggered from the one place
    // that knows a car exists rather than by polling for new ones.
    this.onCar = onCar;
    this.lights = lights;
    this.images = images;
    this.seed = seed;
    this.t = 0;
    this.tiles = new Map();       // 'layer:i' -> lazily built per-tile state
    this.lamps = new Map();       // lamp index -> its state
    this.ground = [];             // light bound for the road, flushed after it
    this.foliage = new Map();     // plant index -> its state, or null for a gap
    this.vents = new Map();       // vent index -> its state, or null for a gap
    this.furn = new Map();        // street furniture index, or null for a gap
    this.birds = [];
    this.initRain();
    this.neonColour = this.readNeonColours();
    this.neonHousing = this.neonHasHousing();
    this._carLights = new Map();  // car image -> where its lights are
    this.bulb = this.findBulb();
    this.cars = [];
    this.events = 0;              // active non-ambient effects, against MAX_EVENTS
    this.changes = 0;             // discrete state changes this frame
    // The 90/10 readout. Counting FRAMES with any motion is the obvious metric
    // and a useless one: a single distant car crossing makes it 100%, which
    // tells you nothing about how busy the scene looks. What matters is how
    // much of the picture is moving, so this accumulates changed AREA instead.
    //
    // And it only samples while the camera is still. Once you walk, parallax
    // changes every pixel on screen, so the number would be a constant 100%
    // and would measure nothing at all. The target -- a mostly-still painting
    // -- is a statement about the scene at rest.
    this.moved = 0;
    this.movedSum = 0;
    this.stillFrames = 0;
    this.frames = 0;
    this.cam = 0;
    this.lastCam = 0;

    const rand = rngFor(seed, 'scheduler');
    this.sched = new Scheduler();
    this.sched.every(CAR_FAR[0], CAR_FAR[1], () => this.spawnCar('far'), rand);
    this.sched.every(CAR_NEAR[0], CAR_NEAR[1], () => this.spawnCar('near'), rand);
    this.sched.every(DRIFT_PERIOD[0], DRIFT_PERIOD[1], () => this.spawnDrift(), rand);
    this.sched.every(LITTER_EVERY[0], LITTER_EVERY[1], () => this.spawnLitter(), rand);
    this.sched.every(FLOCK_EVERY[0], FLOCK_EVERY[1], () => this.spawnFlock(), rand);
  }

  /** Where the light actually is in the lamp sprite.
   *
   *  Find it by BRIGHTNESS in the lit cell, not by diffing the pair. Diffing is
   *  the tidier idea and it is what the paired-states rule was meant to enable,
   *  but it depends on the generator having changed only the bulb -- and this
   *  one redrew the entire lamp, so all 38 rows differ and the centroid of the
   *  difference lands halfway down the post. The result was a glow hanging in
   *  mid-air with no lamp attached to it.
   *
   *  Brightness has no such dependency: the lit head is the brightest thing in
   *  the sprite whatever else changed around it. */
  findBulb() {
    const img = this.images['lamp.png'];
    const w = img.width / 2, h = img.height;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, h).data;

    let best = 0;
    const lum = (i) => 0.30 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
    for (let y = 0; y < h; y++) {
      for (let i = 0; i < w; i++) {
        const p = (y * img.width + i + w) * 4;       // the lit cell
        if (px[p + 3] > 128) best = Math.max(best, lum(p));
      }
    }
    // Everything within a little of the brightest pixel is the light.
    const cut = Math.max(90, best - 40);
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y++) {
      for (let i = 0; i < w; i++) {
        const p = (y * img.width + i + w) * 4;
        if (px[p + 3] > 128 && lum(p) >= cut) { sx += i; sy += y; n++; }
      }
    }
    return n ? { x: sx / n, y: sy / n, w, h } : { x: w / 2, y: 2, w, h };
  }

  /**
   * One tick of a sign's flicker. Shared by the shopfront signs and the rooftop
   * ones, which differ only in how often they do it and where they are drawn.
   *
   * A buzz is a rapid alternation between lit and dropped over a fraction of a
   * second -- a failing tube, not a blinking light. The difference between the
   * two is entirely in the timing.
   */
  buzz(N, dt, step, area) {
    if (N.buzz > 0) {
      N.buzz -= dt;
      N.step -= dt;
      if (N.step <= 0) {
        N.frame = N.frame === N.lit ? (Math.random() < 0.5 ? 2 : N.alt) : N.lit;
        N.step = 0.04 + Math.random() * 0.07;
        this.changes++;
        this.moved += area + 4 * 12 * 12;
      }
      if (N.buzz <= 0) N.frame = N.lit;
    } else {
      N.next -= step;
      if (N.next <= 0 && this.events < MAX_EVENTS) {
        N.buzz = 0.18 + Math.random() * 0.35;
        N.step = 0;
        N.next = N.period ? N.period[0] + Math.random() * (N.period[1] - N.period[0])
                          : NEON_BUZZ[0] + Math.random() * (NEON_BUZZ[1] - NEON_BUZZ[0]);
      }
    }
  }

  /** Does the sign art already include its own housing?
   *
   *  A frame whose outer ring is opaque is a sign with a body. A frame that is
   *  transparent around the edges is bare tubes, and needs one drawn behind it
   *  or it reads as sticks hanging on a wall. Asking the art rather than
   *  hardcoding the answer means regenerated sign art works either way. */
  neonHasHousing() {
    const img = this.images['neon.png'];
    const fw = Math.floor(img.width / 4), h = img.height;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, h).data;
    const at = (ix, iy) => px[(iy * img.width + ix) * 4 + 3] > 128;
    let ring = 0, total = 0;
    for (let i = 0; i < fw; i++) {                 // top and bottom edges
      total += 2;
      if (at(i, 0)) ring++;
      if (at(i, h - 1)) ring++;
    }
    return ring / Math.max(1, total) > 0.6;
  }

  /** The glow colour of each neon frame, read from the frame itself.
   *
   *  The prompt asked for pink, cyan, a dropout and a half-buzz, and this
   *  generation delivered exactly that -- but reading it beats trusting it. A
   *  regenerated sign in different colours keeps working, and a generation that
   *  quietly ignored the brief shows up as a wrong glow rather than as nothing. */
  readNeonColours() {
    const img = this.images['neon.png'];
    const fw = img.width / 4;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, img.height).data;
    const out = [];
    for (let f = 0; f < 4; f++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = 0; y < img.height; y++) {
        for (let i = 0; i < fw; i++) {
          const p = (y * img.width + f * fw + i) * 4;
          if (px[p + 3] < 128) continue;
          const lum = 0.30 * px[p] + 0.59 * px[p + 1] + 0.11 * px[p + 2];
          if (lum < 90) continue;                  // the tube, not its housing
          r += px[p]; g += px[p + 1]; b += px[p + 2]; n++;
        }
      }
      out.push(n ? `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})` : null);
    }
    return out;
  }

visibleNeons(cam) {
    const out = [];
    const i0 = Math.floor((cam - 60) / NEON_SPACING) - 1;
    const i1 = Math.ceil((cam + VIEW_W + 60) / NEON_SPACING);
    for (let i = i0; i <= i1; i++) out.push(this.neon(i));
    return out;
  }

drawNeons(ctx, cam) {
    const img = this.images['neon.png'];
    const fw = img.width / 4, h = img.height;
    for (const N of this.visibleNeons(cam)) {
      const sx = Math.round(N.x - cam) - Math.round(fw / 2);
      ctx.drawImage(img, N.frame * fw, 0, fw, h, sx, NEON_Y, fw, h);
      const colour = this.neonColour[N.frame];
      if (!colour) continue;
      const cx = sx + fw / 2, cy = NEON_Y + h / 2;
      glow(ctx, cx, cy, 13, colour, 0.62);
      // Spill onto the pavement below. This is the half that makes a sign feel
      // like it is lighting a street rather than sitting in front of one.
      glow(ctx, cx, GROUND_Y, 16, colour, 0.16);
    }
  }

  /** Find a sprite's lights by colour, the way the lamp's bulb is found by
   *  difference: the palette reserves warm for headlights and pink for tail
   *  lights, so their positions are in the art and do not need guessing.
   *
   *  It matters because a car at night IS its lights. The body is a flat dark
   *  silhouette on a dark road -- without a glow in the right place it is
   *  invisible, and a glow in the wrong place is worse. */
  carLights(img) {
    if (this._carLights.has(img)) return this._carLights.get(img);
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, img.height).data;
    const near = (i, [r, g, b]) => Math.max(Math.abs(px[i] - r), Math.abs(px[i + 1] - g),
                                            Math.abs(px[i + 2] - b)) < 40;
    const acc = { head: [0, 0, 0], tail: [0, 0, 0], red: [0, 0, 0], blue: [0, 0, 0] };
    for (let y = 0; y < img.height; y++) {
      for (let w = 0; w < img.width; w++) {
        const i = (y * img.width + w) * 4;
        if (px[i + 3] < 128) continue;
            // Split by height. A police car's red roof lamp and its red taillight
        // are the same colour, and the only thing that separates them is that
        // one is on the roof and the other at the bumper.
        const high = y < img.height * 0.34;
        const which = near(i, [255, 217, 138]) || near(i, [255, 181, 74]) ? 'head'
                    : near(i, [79, 227, 255]) ? 'blue'
                    : near(i, [255, 95, 162]) ? (high ? 'red' : 'tail') : null;
        if (which) { acc[which][0] += w; acc[which][1] += y; acc[which][2]++; }
      }
    }
    const pt = a => a[2] ? { x: a[0] / a[2], y: a[1] / a[2] } : null;
    // Fall back to the front and back of the car at axle height.
    const out = {
      head: pt(acc.head) || { x: img.width - 1, y: img.height * 0.7 },
      tail: pt(acc.tail) || { x: 0, y: img.height * 0.7 },
      // Present only on a car with a roof bar, which is how the engine knows
      // it is looking at a police car -- no flag needed.
      red: pt(acc.red),
      blue: pt(acc.blue),
    };
    this._carLights.set(img, out);
    return out;
  }

  /**
   * One tick of a person in a window.
   *
   * Three states, and the timings are what carry the meaning: crossing the room
   * takes a couple of seconds, standing at the glass lasts several, and being
   * out of the room lasts longer than either. Get those wrong and the same three
   * states read as a sprite twitching rather than as somebody at home.
   */
  occupant(w, dt, step) {
    const o = w.occ;
    const span = Math.max(1, w.r[2] - OCC_W);
    // Somewhere in the far half of the room. Picking anywhere meant the target
    // was usually a pixel or two away and a "walk" was a shuffle finished in
    // under a second -- present in the state machine, invisible on screen.
    const across = () => (o.x < span / 2
      ? span * (0.55 + Math.random() * 0.45)
      : span * (Math.random() * 0.45));

    if (o.mode === 'walk') {
      const d = Math.sign(o.to - o.x) * o.v * dt;
      o.x += d;
      this.moved += OCC_W * w.r[3];
      if (Math.abs(o.to - o.x) < 0.15) {
        o.x = o.to;
        o.mode = 'still';
        o.smoking = Math.random() < OCC_SMOKE;
        o.next = OCC_PAUSE[0] + Math.random() * (OCC_PAUSE[1] - OCC_PAUSE[0]);
        this.changes++;
      }
      return;
    }

    if (o.mode === 'away') {
      o.next -= step;
      if (o.next <= 0) {
        o.mode = 'walk';
        o.x = Math.random() < 0.5 ? 0 : span;      // back in from one side
        o.to = across();
        this.changes++;
      }
      return;
    }

    // Standing. Maybe smoking.
    if (o.smoking) {
      o.puff -= step;
      if (o.puff <= 0) {
        o.cig = 1;
        o.puff = OCC_PUFF[0] + Math.random() * (OCC_PUFF[1] - OCC_PUFF[0]);
        this.changes++;
      }
    }
    o.cig = Math.max(0, o.cig - dt * 1.6);

    o.next -= step;
    if (o.next <= 0) {
      if (Math.random() < 0.35) {
        o.mode = 'away';
        o.next = OCC_AWAY[0] + Math.random() * (OCC_AWAY[1] - OCC_AWAY[0]);
      } else {
        o.mode = 'walk';
        o.to = across();
      }
      this.changes++;
    }
  }

  /**
   * The cloud bank at the top of the sky.
   *
   * Each band is two overlapping runs at different speeds, which is what stops
   * a translucent rectangle reading as a translucent rectangle: where they
   * overlap the cloud is denser, and the overlap moves.
   */
  drawClouds(ctx) {
    ctx.save();
    for (let i = 0; i < CLOUD_BANDS.length; i++) {
      const c = CLOUD_BANDS[i];
      const rand = rngFor(this.seed, 'cloud', i);
      for (let k = 0; k < 2; k++) {
        const speed = c.drift * (k ? 1.6 : 1) * (0.6 + rand() * 0.8);
        const w = c.w * (0.7 + rand() * 0.6);
        const span = VIEW_W + w * 2;
        const x = ((this.t * speed + rand() * span) % span) - w;
        const y = LAYER_Y + c.y + (k ? 4 : 0);

        // The gradient fades it top and bottom; the slices fade it left and
        // right. Without the second axis each band is a rectangle with two hard
        // vertical edges, which is exactly what it looked like.
        const g = ctx.createLinearGradient(0, y, 0, y + c.h);
        g.addColorStop(0, `rgba(${CLOUD_RGB},1)`);
        g.addColorStop(0.6, `rgba(${CLOUD_RGB},0.7)`);
        g.addColorStop(1, `rgba(${CLOUD_RGB},0)`);
        ctx.fillStyle = g;

        const slices = 14;
        for (let j = 0; j < slices; j++) {
          const t = (j + 0.5) / slices;
          // A raised sine: zero at both ends, full in the middle.
          ctx.globalAlpha = c.a * Math.pow(Math.sin(t * Math.PI), 1.4);
          const sw = Math.ceil(w / slices) + 1;
          ctx.fillRect(Math.round(x + t * w - sw / 2), Math.round(y), sw, c.h);
        }
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  initRain() {
    this.rain = [];
    for (let b = 0; b < RAIN_BANDS.length; b++) {
      const cfg = RAIN_BANDS[b];
      const rand = rngFor(this.seed, 'rain', b);
      for (let i = 0; i < cfg.n; i++) {
        this.rain.push({
          band: b,
          land: range(rand, RAIN_LAND[b][0], RAIN_LAND[b][1]),
          x: rand() * (VIEW_W + 60) - 30,
          y: rand() * VIEW_H,
          v: range(rand, cfg.speed[0], cfg.speed[1]),
          len: Math.round(range(rand, cfg.len[0], cfg.len[1])),
          a: range(rand, cfg.alpha[0], cfg.alpha[1]),
        });
      }
    }
  }

  updateRain(dt, cam) {
    if (!RAINING) return;
    const w = this.wind();
    for (const d of this.rain) {
      const cfg = RAIN_BANDS[d.band];
      d.y += d.v * dt;
      d.x += w * RAIN_SLANT * cfg.drift * dt * 10;
      if (d.y > d.land) {
        if (Math.random() < SPLASH_CHANCE) this.splash(d.x, d.land, cfg.f);
        d.y = -d.len - Math.random() * 20;
        d.x = Math.random() * (VIEW_W + 60) - 30;
        d.land = range(Math.random, RAIN_LAND[d.band][0], RAIN_LAND[d.band][1]);
      }
      // Wrap sideways too, so a steady wind cannot empty one side of the screen.
      if (d.x < -30) d.x += VIEW_W + 60;
      if (d.x > VIEW_W + 30) d.x -= VIEW_W + 60;
    }
  }

  /**
   * How lit a point on the street is, and by what colour.
   *
   * Returns the single strongest source rather than a sum. Blending several
   * would be more correct and would read as worse: the character would be
   * permanently half-lit by the average of the street instead of passing
   * through distinct pools of light and darkness between them.
   */
  lightAt(screenX) {
    let best = 0, colour = C.lamp, at = screenX;
    for (const L of this.visibleLamps(this.cam)) {
      if (!L.on) continue;
      const lx = L.x - this.cam;
      const k = Math.max(0, 1 - Math.abs(screenX - lx) / 34);
      if (k > best) { best = k; colour = C.lamp; at = lx; }
    }
    for (const N of this.visibleNeonScreen()) {
      const k = Math.max(0, 1 - Math.abs(screenX - N.x) / 30) * 0.8;
      if (k > best) { best = k; colour = N.colour; at = N.x; }
    }
    // Quadratic: light falls away fast, so the lit zone is tight and the walk
    // between two lamps is genuinely dark. `x` is where the source is, which is
    // what lets a shadow know which way to fall.
    return { amount: best * best, colour, x: at };
  }

  /** Fascia signs in screen space, for lighting queries. */
  visibleNeonScreen() {
    const out = [];
    const near = { id: 'near', f: 0.65, src: null };
    for (const [key, t] of this.tiles) {
      if (!key.startsWith('near:') || !t.shopwords) continue;
      const i = +key.slice(5);
      const tx = Math.floor(-this.cam * 0.65) + i * 384;
      for (const W of t.shopwords) {
        if (!W.on) continue;
        out.push({ x: tx + W.r[0] + W.r[2] / 2, colour: W.colour });
      }
    }
    return out;
  }

  /** Where a drop lands: a flat tick and a couple of specks thrown up. */
  splash(x, y, f) {
    // Screen space, unlike everything else in the particle system -- rain is
    // drawn in screen space too, so its splashes have to agree with it or they
    // land somewhere the drop never was.
    const wx = x + this.cam * f;
    particles.emit({
      x: wx, y, vx: 0, vy: 0, life: 0.13,
      size: 2, alpha: 0.5, colour: C_SPLASH, f, g: 0, drag: 0,
    });
    const n = 1 + ((Math.random() * 2) | 0);
    for (let k = 0; k < n; k++) {
      particles.emit({
        x: wx, y: y - 1,
        vx: (Math.random() - 0.5) * 26,
        vy: -8 - Math.random() * 12,
        life: 0.22 + Math.random() * 0.16,
        size: 1, alpha: 0.42, colour: C_SPLASH, f,
        g: 95, drag: 0.4,
      });
    }
  }

  drawRain(ctx, cam, lo, hi) {
    if (!RAINING) return;
    const w = this.wind();
    ctx.save();
    ctx.fillStyle = RAIN_COLOUR;
    for (const d of this.rain) {
      const cfg = RAIN_BANDS[d.band];
      if (cfg.f < lo || cfg.f > hi) continue;
      // Parallax: a drop nearer the camera slides further as you walk.
      const sx = Math.round(d.x - cam * (cfg.f - 1) * 0.15);
      const slant = Math.round(w * RAIN_SLANT * cfg.drift * 0.5);
      ctx.globalAlpha = d.a;
      // Drawn as a stepped diagonal rather than one vertical bar, so wind can
      // actually lean it without needing a rotated draw.
      for (let k = 0; k < d.len; k++) {
        ctx.fillRect(sx + Math.round(slant * k / d.len), Math.round(d.y) + k, 1, 1);
      }
    }
    ctx.restore();
  }

  /** One bird crossing the sky, wings beating on its own clock. */
  spawnFlock() {
    const rand = rngFor(this.seed, 'flock', this.flockN = (this.flockN || 0) + 1);
    const dir = rand() < 0.5 ? 1 : -1;
    const n = Math.round(range(rand, FLOCK_SIZE[0], FLOCK_SIZE[1]));
    // Kept above the rooflines. Lower and they spend the crossing passing over
    // lit windows, where a three-pixel silhouette is unreadable however dark it
    // is.
    const y0 = range(rand, 14, 46);
    const speed = range(rand, FLOCK_SPEED[0], FLOCK_SPEED[1]);
    for (let i = 0; i < n; i++) {
      this.birds.push({
        x: (dir > 0 ? -12 : VIEW_W + 12) - dir * i * (7 + rand() * 9),
        y: y0 + (rand() - 0.5) * 14,
        vy: 0,
        dir,
        v: dir * speed * (0.9 + rand() * 0.2),
        // Each bird flaps at its own rate. A flock beating in unison is the
        // single most obvious tell that they are one object.
        flap: range(rand, FLOCK_FLAP[0], FLOCK_FLAP[1]),
        phase: rand(),
      });
    }
  }

  updateBirds(dt) {
    // Keep something in the sky. The random interval decides when flocks WANT
    // to arrive; this decides how long the sky is allowed to be empty first.
    this.skyEmpty = this.birds.length ? 0 : (this.skyEmpty || 0) + dt * AMBIENCE;
    if (this.skyEmpty > FLOCK_MAX_GAP) {
      this.spawnFlock();
      this.skyEmpty = 0;
    }

    for (let i = this.birds.length - 1; i >= 0; i--) {
      const b = this.birds[i];
      b.x += b.v * dt;
      // A slow rise and fall over the flight, so it is not a sprite sliding.
      b.y += Math.sin(this.t * 1.4 + b.phase * 7) * 5 * dt;
      if (b.x < -30 || b.x > VIEW_W + 30) this.birds.splice(i, 1);
      else this.moved += 12;
    }
  }

  /** The three-pixel chevron, up or down. */
  drawBird(ctx, x, y, up) {
    ctx.fillRect(x, y + (up ? 0 : 1), 1, 1);
    ctx.fillRect(x + 1, y + (up ? 1 : 0), 1, 1);
    ctx.fillRect(x + 2, y + (up ? 0 : 1), 1, 1);
  }

  drawBirds(ctx) {
    if (!this.birds.length) return;
    ctx.save();
    ctx.fillStyle = C_BIRD;
    for (const b of this.birds) {
      const up = Math.floor(this.t / b.flap + b.phase * 10) % 2 === 0;
      this.drawBird(ctx, Math.round(b.x), Math.round(b.y), up);
    }
    ctx.restore();
  }

  /**
   * Split a sprite sheet into cells by where its content actually is.
   *
   * An even split assumes the generator made every object the same width, and
   * it did not: the bus shelter runs x0-69 and the bench x72-107, so halving a
   * 108px sheet at 54 cuts the shelter in two and puts its right-hand end in
   * the bench's cell. Finding the gaps costs one pass over the alpha channel
   * and removes the assumption entirely.
   */
  measureCells(img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, img.height).data;
    const cells = [];
    let start = null;
    for (let i = 0; i <= img.width; i++) {
      let filled = false;
      if (i < img.width) {
        for (let y = 0; y < img.height; y++) {
          if (px[(y * img.width + i) * 4 + 3] > 128) { filled = true; break; }
        }
      }
      if (filled && start === null) start = i;
      else if (!filled && start !== null) { cells.push([start, i - start]); start = null; }
    }
    return cells;
  }

  /** A piece of street furniture at index `i`, or null for a gap. */
  furniture(i) {
    let F = this.furn.get(i);
    if (F !== undefined) { if (F) F.seen = this.frames; return F; }
    const img = this.images['furniture.png'];
    const rand = rngFor(this.seed, 'furn', i);
    if (!img || rand() < FURN_SKIP) { this.furn.set(i, null); return null; }
    F = {
      x: i * FURN_SPACING + (rand() - 0.5) * FURN_JITTER,
      // Benches outnumber shelters: a bus stop is a bigger claim on a street.
      cell: rand() < 0.38 ? 0 : 1,
      seen: this.frames,
    };
    this.furn.set(i, F);
    return F;
  }

  drawFurniture(ctx, cam) {
    const img = this.images['furniture.png'];
    if (!img) return;
    if (!this.furnCells) this.furnCells = this.measureCells(img);
    const cells = this.furnCells;
    if (!cells.length) return;
    const fh = img.height;
    const fw = Math.max(...cells.map(c => c[1]));
    const i0 = Math.floor((cam - fw) / FURN_SPACING) - 1;
    const i1 = Math.ceil((cam + VIEW_W + fw) / FURN_SPACING);
    for (let i = i0; i <= i1; i++) {
      const F = this.furniture(i);
      if (!F) continue;
      const [cx, cw] = cells[Math.min(F.cell, cells.length - 1)];
      const sx = Math.round(F.x - cam);
      if (sx < -cw || sx > VIEW_W) continue;
      // Standing on the pavement, like everything else on the player's plane.
      // The art is bottom-aligned, so the cell drops onto the ground line and
      // whatever empty space is above it costs nothing.
      ctx.drawImage(img, cx, 0, cw, fh, sx, GROUND_Y - fh + 1, cw, fh);
    }
  }

  /** A steam vent at index `i`, or null where the seed leaves a gap. */
  vent(i) {
    let V = this.vents.get(i);
    if (V !== undefined) { if (V) V.seen = this.frames; return V; }
    const rand = rngFor(this.seed, 'vent', i);
    if (rand() < VENT_SKIP) { this.vents.set(i, null); return null; }
    V = {
      x: i * VENT_SPACING + (rand() - 0.5) * VENT_JITTER,
      next: range(rand, VENT_PUFF[0], VENT_PUFF[1]),
      seen: this.frames,
    };
    this.vents.set(i, V);
    return V;
  }

  updateVents(dt, cam) {
    const i0 = Math.floor((cam - 40) / VENT_SPACING) - 1;
    const i1 = Math.ceil((cam + VIEW_W + 40) / VENT_SPACING);
    for (let i = i0; i <= i1; i++) {
      const V = this.vent(i);
      if (!V) continue;
      V.next -= dt * AMBIENCE;
      if (V.next > 0) continue;
      V.next = VENT_PUFF[0] + Math.random() * (VENT_PUFF[1] - VENT_PUFF[0]);
      // A release, not a steady stream: two or three puffs together, then
      // nothing for a few seconds. Continuous steam reads as a smoke machine.
      const n = 3 + ((Math.random() * 3) | 0);
      for (let k = 0; k < n; k++) {
        particles.emit({
          x: V.x + (Math.random() - 0.5) * 5,
          y: GROUND_Y - 1 - Math.random() * 2,
          vx: (Math.random() - 0.5) * 4,
          vy: range(Math.random, VENT_RISE[0], VENT_RISE[1]),
          life: range(Math.random, VENT_LIFE[0], VENT_LIFE[1]),
          size: 1, grow: 0.9,
          alpha: 0.22 + Math.random() * 0.14,
          colour: C_STEAM,
          g: -3.5,               // keeps rising rather than arcing over
          wind: 3.2,             // steam goes where the air goes
          drag: 0.5,
        });
      }
      this.changes++;
    }
  }

  /** A plant at index `i`, or null where the seed leaves a gap. */
  plant(i) {
    let P = this.foliage.get(i);
    if (P !== undefined) { if (P) P.seen = this.frames; return P; }
    const img = this.images['foliage.png'];
    const rand = rngFor(this.seed, 'foliage', i);
    if (!img || rand() < FOLIAGE_SKIP) {
      this.foliage.set(i, null);
      return null;
    }
    P = {
      x: i * FOLIAGE_SPACING + (rand() - 0.5) * FOLIAGE_JITTER,
      cell: (rand() * 4) | 0,
      phase: rand() * Math.PI * 2,
      // A pixel or two of vertical scatter, so a row of them does not read as a
      // fence of identical shrubs planted by a machine.
      drop: (rand() * 3) | 0,
      seen: this.frames,
    };
    this.foliage.set(i, P);
    return P;
  }

  /** Current wind, 0..1-ish, shared by every plant. */
  wind() {
    if (this.gustNext === undefined) {
      this.gustNext = range(rngFor(this.seed, 'gust'), WIND_GUST_EVERY[0], WIND_GUST_EVERY[1]);
      this.gustFor = 0;
    }
    const breeze = Math.sin(this.t * WIND_SPEED);
    // A gust rides on top of the breeze and fades in and out rather than
    // switching, so the air never changes speed instantly.
    const g = this.gustFor > 0
      ? Math.sin((1 - this.gustFor / this.gustLen) * Math.PI)
      : 0;
    return breeze * WIND_BASE + Math.abs(breeze) * g * WIND_GUST;
  }

  updateWind(dt) {
    if (this.gustNext === undefined) this.wind();
    if (this.gustFor > 0) {
      this.gustFor -= dt;
    } else {
      this.gustNext -= dt * AMBIENCE;
      if (this.gustNext <= 0) {
        this.gustLen = range(Math.random, WIND_GUST_FOR[0], WIND_GUST_FOR[1]);
        this.gustFor = this.gustLen;
        this.gustNext = WIND_GUST_EVERY[0]
          + Math.random() * (WIND_GUST_EVERY[1] - WIND_GUST_EVERY[0]);
      }
    }
  }

  drawFoliage(ctx, cam) {
    const img = this.images['foliage.png'];
    if (!img) return;
    const fw = img.width / 4, fh = img.height;
    const w = this.wind();
    const f = 1.35;                       // the foreground layer's parallax
    const i0 = Math.floor((cam * f - fw) / FOLIAGE_SPACING) - 1;
    const i1 = Math.ceil((cam * f + VIEW_W + fw) / FOLIAGE_SPACING);
    for (let i = i0; i <= i1; i++) {
      const P = this.plant(i);
      if (!P) continue;
      const sx = Math.round(P.x - cam * f);
      if (sx < -fw - 8 || sx > VIEW_W + 8) continue;
      const dy = VIEW_H - fh + P.drop;
      // Its own phase, so a row of plants moves as a row of separate plants
      // rather than as one object.
      const bend = w * WIND_GIVE[P.cell] * Math.sin(this.t * WIND_SPEED + P.phase) * 0.5
                 + w * WIND_GIVE[P.cell] * 0.5;
      for (let k = 0; k < WIND_SLICES; k++) {
        const y0 = Math.floor(k * fh / WIND_SLICES);
        const y1 = Math.floor((k + 1) * fh / WIND_SLICES);
        if (y1 <= y0) continue;
        const height = 1 - (y0 + y1) / 2 / fh;      // 0 at the base, 1 at the crown
        const dx = Math.round(bend * height * height);
        ctx.drawImage(img, P.cell * fw, y0, fw, y1 - y0,
                      sx + dx, dy + y0, fw, y1 - y0);
      }
      this.moved += fw * 4;
    }
  }

  /** Lamp state for index `i`, built on first sight. */
  lamp(i) {
    let L = this.lamps.get(i);
    if (L) { L.seen = this.frames; return L; }
    const rand = rngFor(this.seed, 'lamp', i);
    L = {
      x: i * LAMP_SPACING + (rand() - 0.5) * LAMP_JITTER,
      seen: this.frames,
      on: 1, flick: 0, warm: 0,
      next: range(rand, LAMP_FLICKER[0], LAMP_FLICKER[1]),
    };
    this.lamps.set(i, L);
    return L;
  }

  /** Lamp indices touching the viewport, with a margin for the glow. */
  visibleLamps(cam) {
    const out = [];
    const i0 = Math.floor((cam - 40) / LAMP_SPACING);
    const i1 = Math.ceil((cam + VIEW_W + 40) / LAMP_SPACING);
    for (let i = i0; i <= i1; i++) out.push(this.lamp(i));
    return out;
  }

  updateLamps(dt, cam, player) {
    const step = dt * AMBIENCE;
    for (const L of this.visibleLamps(cam)) {
      const want = Math.abs(player.x - L.x) < 48 ? 1 : 0;
      L.warm += (want - L.warm) * (1 - Math.exp(-2.6 * dt));

      if (L.flick > 0) {
        L.flick -= dt;
        const halo = 4 * 18 * 18;
        if (L.flick <= 0) { L.on = 1; this.changes++; this.moved += halo; }
        else {
          const next = Math.random() < 0.42 ? 0 : 1;
          if (next !== L.on) { L.on = next; this.changes++; this.moved += halo; }
        }
      } else {
        L.next -= step;
        if (L.next <= 0 && this.events < MAX_EVENTS) {
          L.flick = 0.12 + Math.random() * 0.24;
          L.next = LAMP_FLICKER[0] + Math.random() * (LAMP_FLICKER[1] - LAMP_FLICKER[0]);
        }
      }
    }
  }

  drawLamps(ctx, cam) {
    const img = this.images['lamp.png'];
    const { x: bx, y: by, w, h } = this.bulb;
    for (const L of this.visibleLamps(cam)) {
      const sx = Math.round(L.x - cam) - Math.round(w / 2);
      const sy = GROUND_Y - h;
      ctx.drawImage(img, L.on ? w : 0, 0, w, h, sx, sy, w, h);
      if (!L.on) continue;
      const cx = sx + bx, cy = sy + by;
      // Proximity warms the halo rather than switching it: idling at 0.55, up to
      // full when you are standing underneath it.
      glow(ctx, cx, cy, 8 + 3 * L.warm, C.lamp, 0.7 + 0.3 * L.warm);
      // The pool on the pavement is wider and much fainter than the head -- that
      // difference is most of what reads as "a lamp lighting a street" rather
      // than "a bright blob".
      glow(ctx, cx, GROUND_Y, 11 + 5 * L.warm, C.lamp, 0.16 + 0.18 * L.warm);
      this.reflect(ctx, cx, C.lamp, 0.9 + 0.4 * L.warm, 6);
    }
  }

  // -- per-tile state -------------------------------------------------------
  // Built on first sight of a tile and cached. Identity is (seed, layer, tile
  // index), NOT the art variant -- so two tiles drawn from the same image light
  // up completely differently, which is what stops a repeated tile reading as
  // a repeat.
  tile(layer, i) {
    const key = layer.id + ':' + i;
    let s = this.tiles.get(key);
    if (s) { s.seen = this.frames; return s; }

    const v = variantAt(layer, i, this.seed);
    const set = (this.lights[layer.id] || [])[v] || {};
    const rand = rngFor(this.seed, layer.id, i);
    s = { seen: this.frames, windows: null, stars: null, beacons: null, roofsigns: null, roofwords: null, shopwords: null, birds: null };

    if (set.window) {
      const cfg = WINDOWS[layer.id] || WIN_FALLBACK;
      s.win = cfg;
      const canHold = (r) => layer.id === 'near'
        && r[2] >= OCC_MIN[0] && r[3] >= OCC_MIN[1];
      s.windows = set.window.map((r) => ({
        r,
        on: rand() < cfg.lit,
        cool: rand() < cfg.cool,
        live: rand() < cfg.live,
        next: range(rand, cfg.period[0], cfg.period[1]),
        occ: canHold(r) && rand() < OCC_CHANCE ? {
          x: rand() * Math.max(1, r[2] - OCC_W),
          to: rand() * Math.max(1, r[2] - OCC_W),
          v: range(rand, OCC_SPEED[0], OCC_SPEED[1]),
          mode: 'still',
          smoking: rand() < OCC_SMOKE,
          cig: 0,
          next: range(rand, OCC_PAUSE[0], OCC_PAUSE[1]),
          puff: range(rand, OCC_PUFF[0], OCC_PUFF[1]),
        } : null,
      }));
    }
    // Only if the art exists. Until assets/roofsign.png is added this is skipped
    // entirely and the skyline just has its warning lights.
    if (set.roofsign && this.images['roofsign.png']) {
      s.roofsigns = set.roofsign.map(r => {
        const pink = rand() < 0.55;
        return {
          r,
          lit: pink ? 0 : 1,
          alt: pink ? 3 : 2,
          frame: pink ? 0 : 1,
          buzz: 0, step: 0,
          period: ROOFSIGN_BUZZ,
          next: range(rand, ROOFSIGN_BUZZ[0], ROOFSIGN_BUZZ[1]),
        };
      });
    }

    // Fascia signs over the shopfronts, and name signs on the parapets. Same
    // machinery, two word pools and two vertical offsets.
    if (set.shopfront) {
      s.shopwords = [];
      for (const r of set.shopfront) {
        const word = pickWord(rand, r[2] * 1.15, false);   // a fascia does not overhang
        if (!word) continue;
        s.shopwords.push({
          r, word,
          colour: ROOFWORD_COLOUR[(rand() * ROOFWORD_COLOUR.length) | 0],
          on: true, buzz: 0, step: 0,
          next: range(rand, ROOFWORD_BUZZ[0], ROOFWORD_BUZZ[1]),
        });
      }
      if (!s.shopwords.length) s.shopwords = null;
    }

    if (set.perch) {
      s.birds = [];
      for (const r of set.perch) {
        if (rand() >= PERCH_CHANCE) continue;
        s.birds.push({
          r,
          face: rand() < 0.5 ? 1 : -1,
          bob: 0,
          next: range(rand, PERCH_FIDGET[0], PERCH_FIDGET[1]),
          // Every bird leaves eventually. Without this the same pigeons sit on
          // the same ledges forever, which is the sort of thing you only notice
          // once and then cannot stop noticing.
          leave: range(rand, PERCH_LEAVE[0], PERCH_LEAVE[1]),
        });
      }
      if (!s.birds.length) s.birds = null;
    }

    if (set.roofbox) {
      s.roofwords = [];
      for (const r of set.roofbox) {
        const word = pickWord(rand, r[2] * ROOFWORD_OVERHANG, true);
        if (!word) continue;
        s.roofwords.push({
          r, word,
          colour: ROOFWORD_COLOUR[(rand() * ROOFWORD_COLOUR.length) | 0],
          on: true, buzz: 0, step: 0,
          next: range(rand, ROOFWORD_BUZZ[0], ROOFWORD_BUZZ[1]),
        });
      }
      if (!s.roofwords.length) s.roofwords = null;
    }

    if (set.beacon) {
      s.beacons = set.beacon.map(r => ({
        r,
        period: range(rand, BEACON_PERIOD[0], BEACON_PERIOD[1]),
        // Independent phase. Real ones are not synchronised, and anything that
        // blinks in unison reads as a machine immediately.
        phase: rand() * Math.PI * 2,
      }));
    }

    if (set.star) {
      const star = (r) => ({
        r,
        b: 0.45 + rand() * 0.55,
        live: rand() < STAR_LIVE,
        next: range(rand, STAR_PERIOD[0], STAR_PERIOD[1]),
      });
      s.stars = set.star.map(star);

      // Extend the field upwards.
      //
      // The stars prompt asked for stars only in the lower part of the frame,
      // on the reasoning that the top of a 256px tile is off-screen slack during
      // play. It is not off-screen on the TITLE screen, which looks 76 rows
      // higher -- so the art's field began below the title and left a band of
      // empty black above it.
      //
      // Filling it in code rather than re-generating the art: a star is a single
      // pixel of one colour, so a procedural one is indistinguishable from a
      // drawn one, and this way the field covers the whole tile however the art
      // happens to be framed next time.
      const ys = set.star.map(r => r[1]);
      const top = Math.min(...ys);
      const perRow = set.star.length / (Math.max(...ys) - top + 1);
      for (let y = STAR_TOP; y < top; y++) {
        // Denser higher up, matching the thinning-toward-the-horizon the art
        // already has: city glow washes them out near the rooftops.
        const density = perRow * (1.35 - 0.5 * (y - STAR_TOP) / Math.max(1, top - STAR_TOP));
        if (rand() < density) {
          s.stars.push(star([8 + ((rand() * (TILE_W - 16)) | 0), y, 1, 1]));
        }
      }
    }

    // One sign per near tile, on a patch of wall clear of the windows. Placed
    // from the seed like everything else, so a given tile always carries its
    // sign in the same spot.
    if (layer.id === 'near' && rand() < NEON_CHANCE) {
      const img = this.images['neon.png'];
      const fw = img.width / 4, fh = img.height;
      const clear = (bx, by) => !(s.windows || []).some(w =>
        bx < w.r[0] + w.r[2] + 2 && bx + fw > w.r[0] - 2 &&
        by < w.r[1] + w.r[3] + 2 && by + fh > w.r[1] - 2);
      for (let t = 0; t < NEON_TRIES; t++) {
        const bx = 12 + Math.floor(rand() * (TILE_W - 24 - fw));
        const by = NEON_BAND[0] + Math.floor(rand() * (NEON_BAND[1] - NEON_BAND[0]));
        if (!clear(bx, by)) continue;
        const pink = rand() < 0.55;
        s.sign = {
          x: bx, y: by,
          lit: pink ? 0 : 1,
          alt: pink ? 3 : 2,
          frame: pink ? 0 : 1,
          buzz: 0, step: 0,
          next: range(rand, NEON_BUZZ[0], NEON_BUZZ[1]),
        };
        break;
      }
    }

    this.tiles.set(key, s);
    return s;
  }

  /** Drop tiles and lamps that have not been visible for a while, so walking a
   *  long way does not grow either map without bound. Lamps are the smaller of
   *  the two but the more numerous: one every 170px, against a tile every 384. */
  evict() {
    if (this.tiles.size >= 64) {
      for (const [k, s] of this.tiles) {
        if (this.frames - s.seen > 600) this.tiles.delete(k);
      }
    }
    for (const map of [this.lamps, this.foliage, this.vents, this.furn]) {
      if (map.size < 64) continue;
      for (const [k, v] of map) {
        if (v && this.frames - v.seen > 600) map.delete(k);
      }
    }
  }

  // -- update ---------------------------------------------------------------
  update(dt, cam, player, layers) {
    this.t += dt;
    this.frames++;
    this.lastCam = this.cam;
    this.cam = cam;
    this.changes = 0;
    this.moved = 0;
    this.sched.update(dt);

    for (const layer of layers) {
      if (!this.lights[layer.id]) continue;
      const [i0, i1] = visibleTiles(layer, cam);
      for (let i = i0; i <= i1; i++) this.updateTile(this.tile(layer, i), layer, i, dt, cam, player);
    }

    this.updateWind(dt);
    this.updateLamps(dt, cam, player);
    this.updateCars(dt);
    this.updateVents(dt, cam);
    this.updateRain(dt, cam);
    this.updateBirds(dt);
    particles.update(dt, this.wind());
    this.evict();

    this.moved += particles.count();
    if (Math.abs(this.cam - this.lastCam) < 0.05) {
      this.movedSum += this.moved / (VIEW_W * VIEW_H);
      this.stillFrames++;
    }
  }

  updateTile(s, layer, i, dt, cam, player) {
    const step = dt * AMBIENCE;

    if (s.windows) {
      const [lo, hi] = (s.win || WIN_FALLBACK).period;
      for (const w of s.windows) {
        if (w.occ && w.on) this.occupant(w, dt, step);
        if (!w.live) continue;
        w.next -= step;
        if (w.next <= 0) {
          w.on = !w.on;
          w.next = lo + Math.random() * (hi - lo);
          this.changes++;
          this.moved += w.r[2] * w.r[3];
        }
      }
    }

    if (s.roofsigns) {
      const img = this.images['roofsign.png'];
      const area = (img.width / 4) * img.height;
      for (const N of s.roofsigns) this.buzz(N, dt, step, area);
    }

    for (const list of [s.roofwords, s.shopwords]) {
      if (!list) continue;
      for (const W of list) {
        if (W.buzz > 0) {
          W.buzz -= dt;
          W.step -= dt;
          if (W.step <= 0) {
            W.on = !W.on;
            W.step = 0.05 + Math.random() * 0.08;
            this.changes++;
            this.moved += textWidth(W.word) * 11;
          }
          if (W.buzz <= 0) W.on = true;
        } else {
          W.next -= step;
          if (W.next <= 0 && this.events < MAX_EVENTS) {
            W.buzz = 0.2 + Math.random() * 0.4;
            W.step = 0;
            W.next = ROOFWORD_BUZZ[0] + Math.random() * (ROOFWORD_BUZZ[1] - ROOFWORD_BUZZ[0]);
          }
        }
      }
    }

    if (s.birds) {
      // `k`, not `i`: `i` is the tile index in this method's signature, and
      // shadowing it here would have the bird's position computed from its
      // index in the list rather than from which tile it is standing on.
      for (let k = s.birds.length - 1; k >= 0; k--) {
        const b = s.birds[k];
        b.next -= step;
        if (b.next <= 0) {
          // A shuffle: turn around, or hop a pixel. Cheap, and it is what stops
          // a row of roosting birds looking like a row of pixels.
          if (Math.random() < 0.4) b.face = -b.face;
          b.bob = 1;
          b.next = PERCH_FIDGET[0] + Math.random() * (PERCH_FIDGET[1] - PERCH_FIDGET[0]);
          this.changes++;
          this.moved += 6;
        }
        if (b.bob > 0) b.bob -= dt * 4;

        b.leave -= step;
        if (b.leave <= 0) {
          // Off it goes, joining the flying flock from where it was sitting.
          const x = tileX(layer, i, cam) + b.r[0];
          this.birds.push({
            x, y: LAYER_Y + b.r[1] - 2, dir: b.face,
            v: b.face * range(Math.random, FLOCK_SPEED[0], FLOCK_SPEED[1]),
            flap: range(Math.random, FLOCK_FLAP[0], FLOCK_FLAP[1]),
            phase: Math.random(),
          });
          s.birds.splice(k, 1);
          this.changes++;
        }
      }
    }

    if (s.sign) {
      const img = this.images['neon.png'];
      this.buzz(s.sign, dt, step, (img.width / 4) * img.height);
    }

    if (s.stars) {
      for (const st of s.stars) {
        if (!st.live) continue;
        st.next -= step;
        if (st.next <= 0) {
          // Three brightness steps, not a sine: a star is one pixel, and one
          // pixel can only really be bright, mid or dim.
          st.b = [0.35, 0.7, 1.0][(Math.random() * 3) | 0];
          st.next = STAR_PERIOD[0] + Math.random() * (STAR_PERIOD[1] - STAR_PERIOD[0]);
          this.changes++;
          this.moved += 1;
        }
      }
    }

}

  // -- cars -----------------------------------------------------------------
  // Traffic is the one thing allowed to cross the whole screen, so it is also
  // the thing kept rarest. The road is usually empty; a car is an event.
  spawnCar(band) {
    if (this.events >= MAX_EVENTS) return;
    const far = band === 'far';
    const f = far ? 0.35 : 1.0;
    const dir = Math.random() < 0.5 ? 1 : -1;
    const roll = Math.random();
    const police = band === 'near' && this.images[POLICE] && roll < POLICE_CHANCE;
    const bus = !police && band === 'near' && this.images[BUS]
      && roll < POLICE_CHANCE + BUS_CHANCE;
    const img = police ? this.images[POLICE]
              : bus ? this.images[BUS]
              : this.images[CARS[(Math.random() * CARS.length) | 0]];
    const left = this.cam * f;
    // Position by the car's WHEELS, not by a fixed top edge. The sprite's height
    // depends on the art, and a coordinate picked for an 8px car puts a 25px one
    // through the pavement.
    const road = (far ? 148 : 178) + VSHIFT;
    const scale = far ? CAR_FAR_SCALE : 1;
    this.cars.push({
      band, f, dir, img, scale,
      // Distant cars ride just above the mid layer's building bases, so the
      // towers occlude them -- which is exactly how traffic reads at a
      // distance: glimpsed between buildings, never fully seen. Near cars sit
      // on the asphalt, which the street art puts below view row 169.
      y: road - Math.round(img.height / scale),
      x: dir > 0 ? left - img.width - 4 : left + VIEW_W + 4,
      v: dir * (far ? 14 + Math.random() * 12 : 46 + Math.random() * 34)
           * (police ? POLICE_SPEED : bus ? BUS_SPEED : 1),
      busState: bus ? 'driving' : null,
      glow: far ? 0 : 1,
    });
    // Its cruising speed, kept so it can return to it after a stop.
    const spawned = this.cars[this.cars.length - 1];
    spawned.v0 = spawned.v;
    if (this.onCar) this.onCar(band, dir, police ? 'police' : bus ? 'bus' : 'car');
  }

  /** The next bus shelter ahead of `x` in the direction `dir`. */
  nextShelter(x, dir) {
    const i0 = Math.floor(x / FURN_SPACING) - 2;
    let best = null, bestD = Infinity;
    for (let i = i0; i <= i0 + 4; i++) {
      const F = this.furniture(i);
      if (!F || F.cell !== 0) continue;
      const d = (F.x - x) * dir;
      if (d > 0 && d < bestD) { bestD = d; best = F; }
    }
    return best ? { x: best.x, d: bestD } : null;
  }

  /** A bus deciding whether to stop, stopping, waiting, or pulling away. */
  driveBus(c, dt) {
    const cells = this.furnCells;
    if (!cells) return;
    const shelterW = cells[0][1];
    const busW = Math.round(c.img.width / c.scale);

    if (c.busState === 'driving') {
      const s = this.nextShelter(c.x, c.dir);
      if (s && s.d < BUS_BRAKE_FROM && s.x !== c.lastStop) {
        // Line the bus up centred on the shelter rather than nose-first.
        c.stopAt = s.x + shelterW / 2 - busW / 2;
        c.lastStop = s.x;
        c.busState = Math.random() < BUS_STOP_CHANCE ? 'stopping' : 'driving';
      }
      return;
    }

    if (c.busState === 'stopping') {
      const left = (c.stopAt - c.x) * c.dir;
      if (left <= 1) {
        // Snap the last pixel closed only when still short of the mark. `left`
        // going negative means the bus is already past it, and assigning
        // stopAt there would teleport it backwards.
        if (left > 0) c.x = c.stopAt;
        c.v = 0;
        c.busState = 'held';
        c.hold = range(Math.random, BUS_HOLD[0], BUS_HOLD[1]);
        // Air brakes. The one sound this thing would make, as a puff.
        for (let k = 0; k < 3; k++) {
          particles.emit({
            x: c.x + (c.dir > 0 ? 6 : busW - 6), y: c.y + c.img.height / c.scale - 2,
            vx: (Math.random() - 0.5) * 14, vy: -3 - Math.random() * 5,
            life: 0.7 + Math.random() * 0.5, size: 1, grow: 1.4,
            alpha: 0.20 + Math.random() * 0.12, colour: C_STEAM,
            g: -2, wind: 2.5, drag: 1.2,
          });
        }
        this.changes++;
      } else {
        // Ease down rather than brake hard: eleven metres of vehicle does not
        // stop on a pixel.
        //
        // The curve has to be sqrt, not linear. Scaling speed linearly with
        // distance-remaining makes the remaining distance shrink in proportion
        // to itself, i.e. geometric decay -- the bus creeps toward the stop
        // asymptotically and takes ~19s to cover the last few pixels. sqrt is
        // what constant deceleration actually looks like (v = sqrt(2as)), so
        // the bus arrives in finite, predictable time. BUS_CREEP keeps the
        // tail of the curve from dragging once it is nearly stopped.
        const eased = Math.abs(c.v0) * Math.sqrt(Math.min(1, left / BUS_BRAKE_FROM));
        c.v = c.dir * Math.max(BUS_CREEP, eased);
      }
      return;
    }

    if (c.busState === 'held') {
      c.hold -= dt * AMBIENCE;
      if (c.hold <= 0) { c.busState = 'leaving'; c.away = 0; }
      return;
    }

    if (c.busState === 'leaving') {
      c.away += dt;
      const t = Math.min(1, c.away / BUS_PULL_AWAY);
      c.v = c.dir * Math.abs(c.v0) * t * t;      // pulls away heavily
      if (t >= 1) c.busState = 'driving';
    }
  }

  updateCars(dt) {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.busState) this.driveBus(c, dt);
      c.x += c.v * dt;
      const sx = c.x - this.cam * c.f;
      if (sx < -c.img.width - 24 || sx > VIEW_W + 24) { this.cars.splice(i, 1); continue; }
      this.changes++;
      // A car vacates the pixels it left and fills the ones it entered, so it
      // dirties roughly twice its own area per frame.
      this.moved += c.img.width * c.img.height * 2;
    }
    this.events = this.cars.length;
  }

  spawnLitter() {
    const w = this.wind();
    // Enters from the side the wind is coming from, so it never appears to be
    // blown against it.
    const fromLeft = w >= 0;
    const n = 1 + ((Math.random() * 3) | 0);
    for (let k = 0; k < n; k++) {
      particles.emit({
        x: this.cam * LITTER_F + (fromLeft ? -6 - k * 6 : VIEW_W + 6 + k * 6),
        y: LITTER_FLOOR - 2 - Math.random() * 6,
        vx: (fromLeft ? 1 : -1) * (22 + Math.random() * 30),
        vy: -10 - Math.random() * 14,
        life: 5 + Math.random() * 5,
        size: 1 + ((Math.random() * 2) | 0),
        alpha: 0.65 + Math.random() * 0.3,
        colour: LITTER_COLOURS[(Math.random() * LITTER_COLOURS.length) | 0],
        f: LITTER_F,
        g: 58,                    // heavier than dust; it wants to be down
        wind: 9,                  // and very much at the mercy of a gust
        drag: 0.3,
        floor: LITTER_FLOOR,
        bounce: 0.35 + Math.random() * 0.28,
      });
    }
  }

  spawnDrift() {
    // Dust through the foreground. Low, slow and sparse: at 1.35 parallax this
    // sweeps past fast enough that more of it would read as noise, not air.
    const n = 1 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      particles.emit({
        x: this.cam * 1.35 + (Math.random() < 0.5 ? -4 : VIEW_W + 4),
        y: 120 + Math.random() * 50,
        vx: (Math.random() < 0.5 ? 1 : -1) * (5 + Math.random() * 9),
        vy: -2 + Math.random() * 4,
        life: 4 + Math.random() * 4,
        size: 1, alpha: 0.16, colour: C.dust, f: 1.35,
        g: 1.5,                  // near enough weightless
        wind: 5,                 // grit in the air, thrown about by gusts
        drag: 0.4,
      });
    }
  }

  // -- draw -----------------------------------------------------------------
  /** Called by drawLayer immediately after each tile of a light-bearing layer,
   *  so lights sit between their own layer and the next one forward. */
  paintTile(ctx, layer, i, x) {
    const s = this.tiles.get(layer.id + ':' + i);
    if (!s) return;
    const far = layer.id === 'mid';

    if (s.windows) {
      for (const w of s.windows) {
        if (!w.on) continue;
        // A lit pane reads as bright in proportion to its area, so the big
        // ground-floor panes get the dimmer colour that the distant towers
        // use. Without this a shopfront outshines the moon.
        const big = w.r[2] * w.r[3] > 40;
        const wc = w.cool ? C.winCool : (far || big ? C.winFar : C.winWarm);

        // Bloom first, so the window itself sits crisply on top of its own halo.
        const bleed = BLOOM[layer.id];
        if (bleed) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = bleed;
          ctx.fillStyle = wc;
          ctx.fillRect(x + w.r[0] - 1, LAYER_Y + w.r[1] - 1, w.r[2] + 2, w.r[3] + 2);
          ctx.restore();
        }

        ctx.fillStyle = wc;
        ctx.fillRect(x + w.r[0], LAYER_Y + w.r[1], w.r[2], w.r[3]);

        // A lit shop window is a lamp. Ground-floor ones throw a pool onto the
        // pavement in front of them and a smear onto the road beyond -- the
        // surface the player is standing on was previously receiving no light
        // from anything.
        if (!far && w.r[1] + w.r[3] > SHOP_SILL && w.r[2] >= 5) {
          const cx = x + w.r[0] + w.r[2] / 2;
          this.pool(cx, GROUND_Y + 1, w.r[2] * 0.9, wc, SPILL_ALPHA);
          this.reflect(ctx, cx, wc, 0.55, w.r[2] * 0.8);
        }

        // Somebody in the room, as a silhouette against their own lit window.
        //
        // Head and torso, standing on the window's sill rather than floating in
        // the middle of it -- a person in a room is on the floor, and the floor
        // is the bottom of the opening.
        const o = w.occ;
        if (o && o.mode !== 'away') {
          const fx = x + w.r[0] + Math.round(o.x);
          const feet = LAYER_Y + w.r[1] + w.r[3];      // the sill
          ctx.fillStyle = C.occupant;
          ctx.fillRect(fx, feet - 4, OCC_W, 4);        // torso
          ctx.fillRect(fx + 1, feet - 6, 2, 2);        // head, centred on it
          if (o.cig > 0.02) {
            // The tip of a cigarette, at hand height beside them.
            ctx.globalAlpha = Math.min(1, o.cig);
            ctx.fillStyle = C.lamp;
            ctx.fillRect(fx + OCC_W, feet - 3, 1, 1);
            ctx.globalAlpha = 1;
          }
        }
      }
    }

    if (s.sign) {
      const N = s.sign;
      const img = this.images['neon.png'];
      const fw = img.width / 4, fh = img.height;
      const bx = x + N.x, by = LAYER_Y + N.y;

      // A housing behind the tubes, but only if the art does not have one.
      //
      // The original sign prompt asked for "abstract tubes only, no letters or
      // symbols" and got exactly that: two bare glowing bars with nothing to
      // mount them to, which read as sticks hanging in mid-air. A dark panel
      // with a lit edge turns the same two bars into an illuminated signboard
      // for the cost of two fillRects -- and switches itself off the moment the
      // art arrives with a body of its own.
      if (!this.neonHousing) {
        ctx.fillStyle = '#16112e';
        ctx.fillRect(bx - 2, by - 2, fw + 4, fh + 4);
        ctx.fillStyle = '#2c2648';
        ctx.fillRect(bx - 2, by - 2, fw + 4, 1);
        ctx.fillRect(bx - 2, by + fh + 1, fw + 4, 1);
      }

      ctx.drawImage(img, N.frame * fw, 0, fw, fh, bx, by, fw, fh);

      const colour = this.neonColour[N.frame];
      if (colour) {
        glow(ctx, bx + fw / 2, by + fh / 2, 17, colour, 1.15);
        this.reflect(ctx, bx + fw / 2, colour, 1.1, fw * 0.7);
        // A short wash down the wall beneath it. Light has to land on something
        // for a sign to look like it is lighting anything.
        glow(ctx, bx + fw / 2, by + fh + 7, 9, colour, 0.20);
      }
    }

    if (s.shopwords) {
      for (const W of s.shopwords) {
        if (!W.on) continue;
        // A fascia board: the ink sits directly on top of the shop's windows,
        // which is where a shop sign goes. Offset from the ink, not the glyph
        // buffer -- its last three rows are empty padding.
        const cx = x + W.r[0] + W.r[2] / 2;
        const by = LAYER_Y + W.r[1] - 9;
        text(ctx, W.word, cx, by, W.colour, 'center');
        glow(ctx, cx, by + 5, textWidth(W.word) * 0.55, W.colour, 1.1);
        this.reflect(ctx, cx, W.colour, 1.3, textWidth(W.word) * 0.55);
      }
    }

    if (s.roofwords) {
      for (const W of s.roofwords) {
        if (!W.on) continue;
        // Straddling the parapet, not perched above it.
        //
        // Offset from the INK, not from the buffer. text.js renders into a
        // canvas GLYPH_PX + 3 tall and draws at y=1, so of its eleven rows only
        // 1..8 carry any pixels and the last three are empty. Offsetting by the
        // buffer height looks like a three-row overlap on paper and renders as a
        // one-row gap -- which is exactly how this ended up hovering.
        const cx = x + W.r[0] + W.r[2] / 2;
        const by = LAYER_Y + W.r[1] - 5;
        text(ctx, W.word, cx, by, W.colour, 'center');
        glow(ctx, cx, by + 5, textWidth(W.word) * 0.58, W.colour, 1.1);
      }
    }

    if (s.roofsigns) {
      const img = this.images['roofsign.png'];
      const fw = img.width / 4, fh = img.height;
      for (const N of s.roofsigns) {
        // The anchor is the roof line, so the sign stands ON it rather than
        // hanging from it: shift up by its own height, and centre it.
        const bx = Math.round(x + N.r[0] - fw / 2);
        const by = LAYER_Y + N.r[1] - fh;
        ctx.drawImage(img, N.frame * fw, 0, fw, fh, bx, by, fw, fh);
        const colour = this.neonColour[N.frame];
        if (colour) glow(ctx, bx + fw / 2, by + fh / 2, 13, colour, 0.85);
      }
    }

    if (s.birds) {
      ctx.save();
      ctx.fillStyle = C_BIRD;
      for (const b of s.birds) {
        const bx = x + b.r[0];
        const by = LAYER_Y + b.r[1] - 2 - (b.bob > 0 ? 1 : 0);
        ctx.fillRect(bx, by + 1, 2, 2);                    // body
        ctx.fillRect(bx + (b.face > 0 ? 2 : -1), by, 1, 1); // head, facing
      }
      ctx.restore();
    }

    if (s.beacons) {
      for (const b of s.beacons) {
        // A brief peak rather than a sine: cubing the positive half leaves the
        // light off for most of its cycle and on for a moment, which is what a
        // warning light does. A plain sine would breathe, not flash.
        const w = Math.sin(this.t * (Math.PI * 2 / b.period) + b.phase);
        const k = w > 0 ? w * w * w : 0;
        if (k < 0.04) continue;
        const cx = x + b.r[0], cy = LAYER_Y + b.r[1];
        glow(ctx, cx + 0.5, cy + 0.5, 4.5, C.beacon, 0.85 * k);
        ctx.globalAlpha = Math.min(1, k * 1.4);
        ctx.fillStyle = C.beacon;
        ctx.fillRect(cx, cy, 1, 1);
        ctx.globalAlpha = 1;
        this.moved += 4 * 5 * 5;
      }
    }

    if (s.stars) {
      for (const st of s.stars) {
        ctx.globalAlpha = st.b;
        ctx.fillStyle = C.star;
        ctx.fillRect(x + st.r[0], LAYER_Y + st.r[1], st.r[2], st.r[3]);
      }
      ctx.globalAlpha = 1;
    }

  }

  /** The haze over one layer: a vertical wash, thickest toward the horizon. */
  drawHaze(ctx, layer, cam) {
    const a = HAZE[layer.id];
    if (!a) return;
    const g = ctx.createLinearGradient(0, HAZE_TOP, 0, VIEW_H);
    g.addColorStop(0, 'rgba(74,48,96,0)');
    g.addColorStop(0.55, `rgba(74,48,96,${a})`);
    g.addColorStop(1, `rgba(74,48,96,${a * 0.75})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, HAZE_TOP, VIEW_W, VIEW_H - HAZE_TOP);

  }

  /**
   * A light smeared down the wet road beneath it.
   *
   * `x` is where the source sits on screen; `strength` scales the whole thing.
   * Stretched vertically rather than mirrored -- wet asphalt smears a light
   * downward, it does not copy it.
   *
   * Drawn as a few stacked bars of falling opacity rather than one smooth
   * gradient, so it bands the way everything else in this game bands. The slow
   * sideways sway is what stops a column of colour reading as a painted stripe.
   */
  reflect(ctx, x, colour, strength = 1, width = 5) {
    if (strength <= 0.02) return;
    // Queue rather than draw.
    //
    // Most light sources are painted during their own layer, and the street is
    // drawn AFTER those layers -- so anything a facade threw onto the road was
    // immediately covered by the road. Only the lamps and cars, which happen to
    // draw after the street, were visible. Collecting them and flushing once the
    // road exists is the fix.
    this.ground.push({ kind: 'reflect', x, colour, strength, width });
  }

  /** Light on the pavement: a pool under a source, queued the same way. */
  pool(x, y, r, colour, alpha) {
    this.ground.push({ kind: 'pool', x, y, r, colour, alpha });
  }

  /** Draw everything queued onto the road and pavement, then clear. */
  flushGround(ctx) {
    for (const it of this.ground) {
      if (it.kind === 'pool') glow(ctx, it.x, it.y, it.r, it.colour, it.alpha);
      else this.drawReflection(ctx, it.x, it.colour, it.strength, it.width);
    }
    this.ground.length = 0;
  }

  drawReflection(ctx, x, colour, strength = 1, width = 5) {
    const sway = Math.sin(this.t * 0.9 + x * 0.35) * REFLECT_WOBBLE;
    const steps = 5;
    const span = REFLECT_BOTTOM - REFLECT_TOP;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = colour;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      // Fades and widens with depth, and sways further the further down it goes.
      ctx.globalAlpha = REFLECT_ALPHA * strength * (1 - t) * (1 - t);
      const w = width * (1 + t * 0.9);
      ctx.fillRect(Math.round(x - w / 2 + sway * t),
                   Math.round(REFLECT_TOP + t * span),
                   Math.max(1, Math.round(w)),
                   Math.ceil(span / steps) + 1);
    }
    ctx.restore();
  }


  /**
   * A bank of smog drifting across, at one of two heights.
   *
   * Each band is a soft vertical gradient rather than a filled rectangle. At
   * this resolution a flat rect of translucent colour reads as a grey box laid
   * on the picture; fading it out top and bottom is what makes it read as
   * something with no edges.
   */
  drawSmog(ctx, zone) {
    const cfg = SMOG[zone];
    for (let i = 0; i < cfg.n; i++) {
      const rand = rngFor(this.seed, 'smog', zone, i);
      const speed = range(rand, cfg.drift[0], cfg.drift[1]);
      const h = range(rand, cfg.h[0], cfg.h[1]);
      const y = range(rand, cfg.y[0], cfg.y[1] - h);
      const w = 170 + rand() * 260;
      const a = range(rand, cfg.a[0], cfg.a[1]);
      // Wraps over a span wider than the screen, so a band is usually only
      // partly in view and never appears to start or stop.
      const span = VIEW_W + w * 2;
      const x = ((this.t * speed + rand() * span) % span) - w;

      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, `rgba(${SMOG_RGB},0)`);
      g.addColorStop(0.5, `rgba(${SMOG_RGB},${a})`);
      g.addColorStop(1, `rgba(${SMOG_RGB},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    }
  }

  /** Cars ride between layers, so they draw after their band's layer rather
   *  than with any single tile. */
  afterLayer(ctx, layer, cam) {
    this.drawHaze(ctx, layer, cam);
    // Distant traffic only. Near-lane cars are drawn later, by drawCars('near'),
    // because they have to sit ON TOP of the reflections the facades and signs
    // throw onto the road -- and those cannot be drawn until the road is.
    if (layer.id !== 'far') return;
    this.drawCars(ctx, cam, 'far');
  }

  drawCars(ctx, cam, band) {
    const list = this.cars.filter(c => c.band === band);
    if (!list.length) return;

    // Geometry once, used by both passes. Light positions come from the
    // full-size sprite and are divided by the factor it is drawn at, so a
    // distant car's headlight lands on its headlight rather than near it.
    const parts = list.map(c => {
      const sx = Math.round(c.x - cam * c.f);
      const w = Math.round(c.img.width / c.scale);
      const h = Math.round(c.img.height / c.scale);
      const L = this.carLights(c.img);
      const px = p => p.x / c.scale;
      const py = p => p.y / c.scale;
      const at = p => sx + (c.dir > 0 ? px(p) : w - 1 - px(p));
      return { c, sx, w, h, L, py, at, r: Math.max(5, w * 0.18) };
    });

    // Pass one: the road. A car's reflection lies on the asphalt underneath it,
    // so the car has to cover it -- drawing them in one pass painted every
    // car's own reflection across its lower half.
    for (const { c, L, at, r } of parts) {
      if (!c.glow) continue;
      this.reflect(ctx, at(L.head), C.winWarm, 0.8, 7);
      this.reflect(ctx, at(L.tail), C.neonA, 0.5, 5);
      if (L.red && L.blue) {
        const onRed = Math.floor(this.t / POLICE_FLASH) % 2 === 0;
        this.reflect(ctx, at(onRed ? L.red : L.blue),
                     onRed ? C.neonA : C.neonB, 1.5, 9);
      }
    }
    this.flushGround(ctx);

    // Pass two: the cars themselves, and the glows that belong in front of them.
    for (const { c, sx, w, h, L, py, at, r } of parts) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (c.dir < 0) {
        ctx.translate(sx + w, c.y);
        ctx.scale(-1, 1);
        ctx.drawImage(c.img, 0, 0, c.img.width, c.img.height, 0, 0, w, h);
      } else {
        ctx.drawImage(c.img, 0, 0, c.img.width, c.img.height, sx, c.y, w, h);
      }
      ctx.restore();

      glow(ctx, at(L.head), c.y + py(L.head), r, C.winWarm, c.glow ? 0.85 : 0.5);
      glow(ctx, at(L.tail), c.y + py(L.tail), r * 0.6, C.neonA, c.glow ? 0.6 : 0.35);

      // The roof bar. Alternating rather than pulsing: a real one hands over
      // between two lamps, so one is always lit and the pair never blink off
      // together.
      if (L.red && L.blue) {
        const onRed = Math.floor(this.t / POLICE_FLASH) % 2 === 0;
        const lamp = onRed ? L.red : L.blue;
        glow(ctx, at(lamp), c.y + py(lamp), r * 1.3, onRed ? C.neonA : C.neonB, 1.3);
        this.moved += 4 * 12 * 12;
      }

      if (c.glow) {
        // A pool thrown forward onto the road, which is what makes a car read
        // at this distance -- the lamp does the same thing.
        glow(ctx, at(L.head) + c.dir * r * 1.4, c.y + h - 1, r * 1.5, C.winWarm, 0.30);
      }
    }
  }

  /** The moon. Its own thing: one sprite, its own parallax, and a halo drawn
   *  in code so it can breathe. */
  drawMoon(ctx, cam) {
    const img = this.images['moon.png'];
    const x = Math.floor(232 - cam * 0.03);
    const y = 22;
    // A very slow breath -- 24 seconds a cycle, amplitude small enough that you
    // notice it only if you stop and look, which is the point.
    const pulse = 0.86 + 0.14 * Math.sin(this.t * (Math.PI * 2 / 24));
    glow(ctx, x + img.width / 2, y + img.height / 2, 26, C.star, 0.30 * pulse);
    ctx.drawImage(img, x, y);
  }

  /** Particles on the player's plane and behind: they belong behind the
   *  foreground railing, not in front of it. */
  drawParticles(ctx, cam) { particles.draw(ctx, cam, -Infinity, 1.01); }

  /** And the foreground drift, which is nearer than everything. */
  drawNearParticles(ctx, cam) { particles.draw(ctx, cam, 1.02, Infinity); }

  stats() {
    return {
      tiles: this.tiles.size,
      cars: this.cars.length,
      particles: particles.count(),
      // Share of the screen in motion, averaged over frames where the camera
      // was still. This is the 90/10 number.
      motion: this.stillFrames ? this.movedSum / this.stillFrames : 0,
    };
  }
}
