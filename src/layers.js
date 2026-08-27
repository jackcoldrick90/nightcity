// The parallax stack, and the tiling renderer that draws it.
//
// Everything here works in LOW-RES pixels: the world is drawn on a 320x180
// buffer and blitted once to the visible canvas at 4x. That is what makes this
// true pixel art rather than big art shrunk down -- a twinkling star is
// literally one pixel, and nothing can land off-grid by accident.
//
// Art comes off the generator at 1536x1024 and is conformed down by 4 to
// 384x256, so every tile is 384 wide and 256 tall. Layers are drawn at
// LAYER_Y = -76 so their bottom edge meets the bottom of the viewport; the
// visible band is image rows 76..256, and the extra height above is slack.

import { hash32, mod } from './rng.js';

export const VIEW_W = 320;
export const SCALE = 4;

export const TILE_W = 384;
export const TILE_H = 256;

/**
 * How tall the viewport is, decided once at load.
 *
 * Every tile is 256 rows tall but only 180 are normally shown, so there are 76
 * rows of finished art -- upper storeys and open sky -- sitting above the
 * viewport at all times. Landscape only ever glimpses them, during the title
 * pan.
 *
 * On a screen that is taller than it is wide, showing all 256 is close to free:
 * the art already exists, the street keeps its full width (which a side-scroller
 * cannot do without), and the canvas fills far more of a phone held upright than
 * a 16:9 letterbox does. Narrowing the view to fit portrait would be the
 * alternative, and it would mean seeing less street ahead than the character's
 * own stride -- adapting the game by breaking it.
 *
 * `?tall=1` forces it, for looking at the portrait layout on a desktop.
 */
const TALL = new URLSearchParams(location.search).has('tall')
  || (window.innerWidth > 0 && window.innerHeight / window.innerWidth > 1.1);

export const VIEW_H = TALL ? TILE_H : 180;   // 256 or 180
export const LAYER_Y = VIEW_H - TILE_H;      // 0 or -76
export const GROUND_Y = 226 + LAYER_Y;       // 226 or 150 — the walkable surface

/**
 * The vertical rows scattered through the game -- where rain lands, where the
 * asphalt starts, what height a car sits at -- were all authored as rows of the
 * original 180-row viewport. Each is really a fixed row of the 256-tall tile
 * seen through that viewport, so adding VSHIFT moves one into whichever
 * viewport is currently in use. It is 0 whenever VIEW_H is 180.
 */
export const VSHIFT = LAYER_Y + 76;

// Back to front. `f` is the parallax factor: 0 never moves, 1 moves with the
// world, >1 is nearer than the player and sweeps past faster.
//
// The variant counts are the answer to the one weakness of a single tiling
// strip: a lone 384px tile repeats every 1.2 screens, which is glaring on the
// near layers. Three interchangeable tiles picked by a seeded hash push the
// repeat out to several screens and make it non-obvious. The far layers stay
// single-tile on purpose -- nobody clocks a repeating silhouette at 0.15.
export const LAYERS = [
  { id: 'sky',    f: 0.00, src: ['sky.png'] },
  { id: 'stars',  f: 0.05, src: ['stars.png'] },
  { id: 'far',    f: 0.15, src: ['far.png'] },
  { id: 'mid',    f: 0.35, src: ['mid_0.png', 'mid_1.png', 'mid_2.png'] },
  { id: 'near',   f: 0.65, src: ['near_0.png', 'near_1.png', 'near_2.png'] },
  // One tile, not three. Three separate generations disagreed about the same
  // continuous surface -- pavement brightness varied by 10 luminance points and
  // the kerb by 18 -- and street_0 additionally had diagonal paving joints and a
  // gritty band the others lacked. Matching their tone helped but could not make
  // them the same road. A road is uniform; one tile is the honest way to say so.
  { id: 'street', f: 1.00, src: ['street_1.png'] },
  // Drawn over the player, so it has to be a separate pass.
  { id: 'fg',     f: 1.35, src: ['fg_1.png'], over: true },
];

export const BY_ID = Object.fromEntries(LAYERS.map(l => [l.id, l]));

/**
 * Screen x of tile 0's left edge for this layer.
 *
 * The floor is not optional. Sub-pixel parallax makes every layer shimmer at
 * once as the camera moves, and it is the single most recognisable way for
 * pixel art to look cheap.
 */
export function layerOffset(layer, cam) {
  return Math.floor(-cam * layer.f);
}

/** Inclusive range of tile indices touching the viewport. */
export function visibleTiles(layer, cam) {
  const off = layerOffset(layer, cam);
  return [Math.floor(-off / TILE_W), Math.floor((VIEW_W - 1 - off) / TILE_W)];
}

/** Which art variant tile `i` uses. Stable for a given seed. */
export function variantAt(layer, i, seed) {
  if (layer.src.length === 1) return 0;
  return hash32(seed, layer.id, i) % layer.src.length;
}

/** Screen x of tile `i`'s left edge. */
export function tileX(layer, i, cam) {
  return layerOffset(layer, cam) + i * TILE_W;
}

/**
 * Draw one layer's visible tiles, then hand each tile to `after` so the
 * ambience system can paint that tile's lights immediately on top of it --
 * lights have to sit between their own layer and the next one forward, not in
 * a single pass at the end.
 */
export function drawLayer(ctx, layer, images, cam, seed, after) {
  const [i0, i1] = visibleTiles(layer, cam);
  for (let i = i0; i <= i1; i++) {
    const v = variantAt(layer, i, seed);
    const x = tileX(layer, i, cam);
    ctx.drawImage(images[layer.src[v]], x, LAYER_Y);
    if (after) after(layer, i, x, v);
  }
}

export { mod };
