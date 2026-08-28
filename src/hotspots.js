// The things you can walk up to and press E on.
//
// They follow Career Quest's door philosophy: a hotspot REACTS as you approach
// -- the prop wakes, a glow warms, a prompt fades in -- rather than seizing
// control to play a cutscene at you. You keep input the whole time, and the
// card is an offer you can walk away from, not a wall.
//
// Props sit on the street plane (parallax 1), independent of the tile grid, so
// a hotspot's world x is just a world x.

import { GROUND_Y } from './layers.js';

export const PROP_W = 16;
export const PROP_H = 26;

export const HOTSPOTS = [
  {
    x: 300, prop: 0, radius: 26,
    title: 'CORNER SHOP',
    body: 'Still open. The bell over the door has been broken for a year and nobody has mentioned it.',
  },
  {
    x: 880, prop: 1, radius: 24,
    title: 'VENDING MACHINE',
    body: 'Row C is empty. Row C has always been empty. The light still hums.',
  },
  {
    x: 1520, prop: 2, radius: 30,
    title: 'BUSKER',
    body: 'Playing to an empty street and not minding it. The case is open out of habit.',
  },
];

export class Hotspots {
  constructor(images) {
    this.images = images;
    this.state = HOTSPOTS.map(() => ({ warm: 0, active: 0, open: false }));
    this.card = null;          // index of the open card, or null
  }

  /** Returns the hotspot the player is standing in range of, or -1. */
  nearest(player) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < HOTSPOTS.length; i++) {
      const d = Math.abs(player.x - HOTSPOTS[i].x);
      if (d < HOTSPOTS[i].radius && d < bestD) { best = i; bestD = d; }
    }
    return best;
  }

  update(dt, player, interactPressed) {
    const near = this.nearest(player);
    for (let i = 0; i < HOTSPOTS.length; i++) {
      const s = this.state[i];
      const want = i === near ? 1 : 0;
      // Ease rather than switch. A prop that snaps on the frame you cross a
      // radius reads as a trigger volume; one that warms over a third of a
      // second reads as noticing you.
      s.warm += (want - s.warm) * (1 - Math.exp(-3.4 * dt));
      s.active = s.warm;
    }
    // Walking away closes the card and re-arms the hotspot: an offer, not a wall.
    if (this.card !== null && near !== this.card) this.card = null;
    if (interactPressed && near >= 0) this.card = this.card === near ? null : near;
    return near;
  }

  draw(ctx, cam) {
    const img = this.images['props.png'];
    for (let i = 0; i < HOTSPOTS.length; i++) {
      const h = HOTSPOTS[i], s = this.state[i];
      const x = Math.round(h.x - cam) - PROP_W / 2;
      if (x < -PROP_W || x > 320) continue;
      // Cross-fade the dormant and active cells rather than picking one, so
      // the reaction is continuous with the proximity ease.
      ctx.drawImage(img, h.prop * 2 * PROP_W, 0, PROP_W, PROP_H, x, GROUND_Y - PROP_H, PROP_W, PROP_H);
      if (s.active > 0.01) {
        ctx.save();
        ctx.globalAlpha = s.active;
        ctx.drawImage(img, (h.prop * 2 + 1) * PROP_W, 0, PROP_W, PROP_H, x, GROUND_Y - PROP_H, PROP_W, PROP_H);
        ctx.restore();
      }
    }
  }
}
