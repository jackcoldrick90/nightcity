// Night City — loop, low-res buffer, camera, draw order.
//
// The one structural decision everything else rests on: all world drawing
// happens on an offscreen 320x180 buffer, which is blitted ONCE to the visible
// 1280x720 canvas with smoothing off. Career Quest drew large source art at 4x
// with no internal buffer, which is why it never quite reads as pixel art. With
// a real buffer a twinkling star is literally one pixel, a glow is a few
// chunky rings, and nothing can land off-grid by accident.
//
// The city tiles forever in both directions, so there is no level width and no
// camera clamp. Tile indices go negative when you walk left of the origin.

import { LAYERS, VIEW_W, VIEW_H, SCALE, TILE_W, TILE_H, LAYER_Y, GROUND_Y,
         drawLayer, layerOffset, visibleTiles } from './layers.js';
import { LIGHTS } from './lights.js';
import { Player } from './player.js';
import { Ambience, setAmbience } from './ambience.js';
import { Hotspots, HOTSPOTS, PROP_W } from './hotspots.js';
import { Pedestrians, PED_INTERVAL, loadPedFrames, CAST_IMAGES } from './pedestrians.js';
import { Soundtrack } from './audio.js';
import * as particles from './particles.js';
import { loadFont, text, wrap } from './text.js';

// ---------------------------------------------------------------------------
// Flags. Deliberately URL-driven rather than a menu: these exist to answer
// questions about the build, not to be played with.
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const SEED = params.get('seed') || 'nightcity';
const STATIC = params.has('static');          // freeze the city, for an A/B
const GRID = params.has('grid');              // tile boundaries and the ground line

// ---------------------------------------------------------------------------
// Canvas: one low-res buffer, one visible surface
// ---------------------------------------------------------------------------
const view = document.getElementById('game');
view.width = VIEW_W * SCALE;
view.height = VIEW_H * SCALE;
const vctx = view.getContext('2d', { alpha: false });

const buf = document.createElement('canvas');
buf.width = VIEW_W;
buf.height = VIEW_H;
const ctx = buf.getContext('2d', { alpha: false });

function present() {
  vctx.imageSmoothingEnabled = false;
  vctx.drawImage(buf, 0, 0, VIEW_W, VIEW_H, 0, 0, view.width, view.height);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const KEYS = {
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyW: 'jump', Space: 'jump', ArrowUp: 'jump',
  ShiftLeft: 'run', ShiftRight: 'run',
  KeyE: 'interact',
};
const held = new Set();
const input = { left: false, right: false, jump: false, run: false,
                jumpPressed: false, interactPressed: false };
let debug = false;

addEventListener('keydown', e => {
  // Any keypress is the gesture browsers require before audio may play. It has
  // to live here rather than in begin(), because `?play=1` skips the title and
  // begin() never runs on that route.
  audio.start();
  if (e.code === 'Backquote') { debug = !debug; e.preventDefault(); return; }
  if (e.code === 'KeyM') { muted = !muted; audio.setMuted(muted); e.preventDefault(); return; }
  // Deliberately does NOT start the game. Entering is a decision, made by
  // pressing START, so a stray keypress cannot skip past the title.
  if (mode === MODE.TITLE) return;
  const k = KEYS[e.code];
  if (!k) return;
  if (!held.has(k)) {
    if (k === 'jump') input.jumpPressed = true;
    if (k === 'interact') input.interactPressed = true;
  }
  held.add(k);
  e.preventDefault();
});
addEventListener('keyup', e => {
  const k = KEYS[e.code];
  if (k) held.delete(k);
});

// ---------------------------------------------------------------------------
// Touch
//
// The buttons drive the same `held` set the keyboard does, so nothing
// downstream knows or cares which one moved the character.
// ---------------------------------------------------------------------------
// `?touch=1` forces the controls on, so the mobile layout can be looked at on a
// desktop without device emulation. Reads the query string directly rather than
// the shared `params`, which is declared further down the file.
const TOUCH = new URLSearchParams(location.search).has('touch')
  || matchMedia('(pointer: coarse)').matches
  || navigator.maxTouchPoints > 0;
let interactBtn = null;

// Holding a direction long enough breaks into a run. A fifth button would be
// one more thing to find with a thumb while watching the street, and running is
// not a decision you make -- it is what happens when you keep going.
const RUN_AFTER = 0.6;
let movingFor = 0;

function initTouch() {
  document.body.classList.add('is-touch');
  interactBtn = document.querySelector('.tbtn.interact');

  for (const btn of document.querySelectorAll('.tbtn')) {
    const act = btn.dataset.act;

    btn.addEventListener('pointerdown', e => {
      e.preventDefault();
      // Capture so the release always lands on this button. Without it a thumb
      // that slides off never fires pointerup here and the character walks on
      // forever.
      try { btn.setPointerCapture(e.pointerId); } catch { /* not supported */ }
      btn.classList.add('down');
      if (act === 'mute') {
        muted = !muted;
        audio.setMuted(muted);
        document.body.classList.toggle('muted', muted);
        return;
      }
      held.add(act);
      if (act === 'jump') input.jumpPressed = true;
      if (act === 'interact') input.interactPressed = true;
    });

    const release = e => {
      e.preventDefault();
      btn.classList.remove('down');
      if (act !== 'mute') held.delete(act);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    // Android raises its own long-press menu through a different route than the
    // iOS callout, so the CSS is not enough on its own.
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }
}

function syncInput() {
  input.left = held.has('left');
  input.right = held.has('right');
  input.jump = held.has('jump');
  input.run = held.has('run');
}
function clearPresses() {
  input.jumpPressed = false;
  input.interactPressed = false;
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------
// Any pointer press is a user gesture, which is what the autoplay policy wants
// before audio may play -- so it is worth taking. It does not start the game;
// only the START button does that.
addEventListener('pointerdown', () => audio.start());

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('failed to load ' + src));
    img.src = src;
  });
}

const NEEDED = [
  ...LAYERS.flatMap(l => l.src),
  'moon.png', 'car_3.png', 'car_4.png', 'neon.png',
  'props.png', 'lamp.png', 'main_character.png',
];

const images = {};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const player = new Player(180, GROUND_Y);
let ambience, hotspots, pedestrians, sheet;
const audio = new Soundtrack();
let muted = false;
let cam = 0;

// The title sits on the skyline and the game happens on the street, and they are
// the same scene forty pixels apart. `camY` is how far the world is pushed down
// the screen: at TITLE_Y the viewport shows the top of the 256px-tall art -- sky,
// stars, rooftops -- and at 0 it shows the bottom, where the pavement and the
// character are. Starting the game is just easing between them.
//
// The alternative was a separate title scene with its own background, which is
// what Career Quest did. Doing it as one continuous world costs nothing extra
// and means the city you look at while reading the title is the city you then
// walk into, already alive and already lit.
const MODE = { TITLE: 'title', START: 'start', PLAY: 'play' };
// How far up the title screen sits. 76 = -LAYER_Y, which puts the art's top edge
// at the top of the viewport and gives the longest possible pan down to the
// street.
//
// That framing showed the sky's darkest band -- tile rows 0 to 99 -- across the
// top half of the screen. The fix is not to frame it lower and shorten the pan,
// it is to put something in that band: the star field is extended upwards in
// ambience.js to cover it, because a night sky with stars in it is not a black
// bar, it is a night sky.
// Exactly the art that sits above the viewport, so the pan reveals all of it and
// no more. In the tall portrait view nothing is hidden, so there is no pan.
const TITLE_Y = TILE_H - VIEW_H;
const START_SECONDS = 1.5;
let mode = params.has('play') ? MODE.PLAY : MODE.TITLE;
let camY = mode === MODE.PLAY ? 0 : TITLE_Y;
let titleT = 0;                  // seconds on the title, for the prompt pulse
let startT = 0;                  // progress through the pan, in seconds

// The player is simulated on the title screen too -- he is simply below the
// viewport. Feeding him a dead input keeps him standing idle there, so when the
// camera arrives he is already breathing rather than snapping to life.
const IDLE_INPUT = { left: false, right: false, jump: false, run: false,
                     jumpPressed: false, interactPressed: false };

function begin() {
  if (mode !== MODE.TITLE) return;
  mode = MODE.START;
  startT = 0;
  const menu = document.getElementById('menu');
  if (menu) menu.hidden = true;
}

// ---------------------------------------------------------------------------
// Title menu and About
// ---------------------------------------------------------------------------
function initMenu() {
  const menu = document.getElementById('menu');
  const about = document.getElementById('about');
  const openBtn = document.getElementById('btn-about');
  const closeBtn = document.getElementById('about-close');

  if (mode !== MODE.TITLE && menu) menu.hidden = true;   // ?play=1 skips the title

  document.getElementById('btn-start')?.addEventListener('click', () => {
    audio.start();      // the click is the gesture browsers require
    begin();
  });

  const setAbout = open => {
    if (!about) return;
    about.hidden = !open;
    if (open) { audio.start(); closeBtn?.focus(); }
    else openBtn?.focus();
  };
  openBtn?.addEventListener('click', () => setAbout(true));
  closeBtn?.addEventListener('click', () => setAbout(false));
  // Clicking the backdrop closes it; clicking the panel itself does not.
  about?.addEventListener('pointerdown', e => { if (e.target === about) setAbout(false); });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && about && !about.hidden) { setAbout(false); e.preventDefault(); }
  });
}
let fps = 60, fpsAcc = 0, fpsFrames = 0;

function updateCamera(dt) {
  // Look ahead in the direction of travel, scaled by speed, so you can see what
  // you are walking into. Exponential smoothing keeps it frame-rate independent;
  // the vertical axis is fixed because the ground never changes height.
  const lead = player.facing * 14 + player.vx * 0.55;
  const target = player.x + lead - VIEW_W * 0.5;
  cam += (target - cam) * (1 - Math.exp(-6.5 * dt));
}

function tick(dt) {
  syncInput();

  // Touch has no shift key, so the run comes from persistence instead.
  if (TOUCH) {
    if (input.left || input.right) movingFor += dt;
    else movingFor = 0;
    input.run = movingFor > RUN_AFTER;
  }

  if (mode === MODE.TITLE) {
    titleT += dt;
  } else if (mode === MODE.START) {
    startT += dt;
    const t = Math.min(1, startT / START_SECONDS);
    // Ease out cubic: leaves the skyline quickly, settles onto the street
    // gently. A linear pan reads as a machine moving a camera.
    camY = TITLE_Y * (1 - Math.pow(t, 3));
    if (t >= 1) { camY = 0; mode = MODE.PLAY; }
  }

  audio.update(dt);

  player.update(dt, mode === MODE.PLAY ? input : IDLE_INPUT);
  updateCamera(dt);

  const near = hotspots.update(dt, player, input.interactPressed);
  if (interactBtn) interactBtn.classList.toggle('avail', near >= 0 && mode === MODE.PLAY);
  ambience.update(dt, cam, player, LAYERS);
  pedestrians.update(dt, cam);

  // Footstep and landing feedback, off the animator's contact events -- so both
  // the puff and the sound land exactly when the foot does. Driving them from
  // the animation rather than a timer is what keeps them in step with the legs
  // at every speed, instead of drifting against them.
  for (const _ of player.events.footstep) {
    const strength = Math.min(1, player.speed / 63);
    particles.footDust(player.x, GROUND_Y, player.facing, strength);
    audio.one('step', {
      // A walk is softer than a run, and the pitch is scattered a little so a
      // repeated step stays a step rather than becoming a metronome.
      gain: 0.55 + 0.45 * strength,
      rate: 0.92 + Math.random() * 0.16,
    });
  }
  if (player.events.land !== null) {
    particles.landDust(player.x, GROUND_Y, player.events.land);
    // Same sound, heavier and lower -- otherwise a landing is the one time the
    // feet hit the ground silently, which reads as a bug next to the walking.
    audio.one('step', { gain: 1.5, rate: 0.8 });
  }

  clearPresses();
  draw(near);
}

// ---------------------------------------------------------------------------
// Draw
// ---------------------------------------------------------------------------
function draw(near) {
  ctx.imageSmoothingEnabled = false;

  // Everything in the world is drawn through one vertical offset, so the pan
  // needs no cooperation from any of it. The title text is drawn after this
  // block is unwound, because it belongs to the screen and not to the city.
  ctx.save();
  ctx.translate(0, Math.round(camY));

  for (const layer of LAYERS) {
    if (layer.over) continue;                       // fg draws after the player
    drawLayer(ctx, layer, images, cam, SEED,
              (l, i, x) => ambience.paintTile(ctx, l, i, x));
    if (layer.id === 'stars') {
      ambience.drawMoon(ctx, cam);
      // Cloud goes over the stars it covers, and under everything built.
      ambience.drawClouds(ctx);
      // Birds fly in front of the cloud and behind the skyline, so they pass
      // out of sight behind towers rather than over them.
      ambience.drawBirds(ctx);
    }
    ambience.afterLayer(ctx, layer, cam);
  }

  // Smog across the rooftops: after the buildings, so it drifts in front of
  // them rather than being painted over by the next layer.
  ambience.drawSmog(ctx, 'sky');

  // Lamps stand on the pavement with the player, so they belong here -- after
  // the street, before he does.
  // Street furniture sits against the building line, behind the people walking
  // past it and behind the lamps.
  ambience.drawFurniture(ctx, cam);
  ambience.drawLamps(ctx, cam);
  // Everything the facades and traffic threw onto the ground, now that the
  // ground has actually been drawn.
  ambience.flushGround(ctx);
  hotspots.draw(ctx, cam);
  // Before the player: he is at depth 0, nearest the kerb, so he passes in
  // front of everyone.
  pedestrians.draw(ctx, cam);
  drawShadow();
  drawPlayer();

  // Near-lane traffic last of the world objects.
  //
  // The road is below the pavement on screen, which means it is NEARER the
  // camera -- so a bus passing has to occlude the people on the pavement, not
  // slide behind them. Drawing it before them made pedestrians appear to walk
  // on top of a moving bus.
  //
  // It still comes after flushGround, so the reflections it and the facades
  // cast onto the road stay underneath it.
  ambience.drawCars(ctx, cam, 'near');

  // Steam and footstep grit sit on the player's plane, so they go behind the
  // foreground railing rather than in front of it.
  ambience.drawParticles(ctx, cam);
  // Rain falling behind the foreground railing.
  ambience.drawRain(ctx, cam, -Infinity, 1.01);

  const fg = LAYERS.find(l => l.over);
  drawLayer(ctx, fg, images, cam, SEED);
  // After the railing: planting is the nearest thing in the frame.
  ambience.drawFoliage(ctx, cam);
  // And a low bank in the foreground, in front of everything.
  ambience.drawSmog(ctx, 'ground');

  // Only the foreground drift, which is nearer than the railing.
  ambience.drawNearParticles(ctx, cam);
  // And the near band, in front of everything.
  ambience.drawRain(ctx, cam, 1.02, Infinity);
  ctx.restore();

  if (mode !== MODE.PLAY) drawTitle();
  if (near >= 0 && mode === MODE.PLAY) drawPrompt(near);
  if (hotspots.card !== null && mode === MODE.PLAY) drawCard(hotspots.card);
  if (GRID) drawGrid();

  present();
  if (debug) drawDebug();
}

function drawTitle() {
  // Fades out over the first half of the pan, so the words are gone before the
  // street arrives and the eye has one thing to look at at a time.
  const fade = mode === MODE.TITLE ? 1
             : Math.max(0, 1 - startT / (START_SECONDS * 0.5));
  if (fade <= 0) return;

  ctx.save();
  ctx.globalAlpha = fade;

  // No band behind the words. One was added on the reasoning that 1-bit glyphs
  // have no outline to survive a busy, light-speckled skyline -- but it read as
  // a black bar laid across the picture, which is a worse problem than the one
  // it solved. Sitting the title high, where the sky is plainest, does the same
  // job and leaves the city visible.
  text(ctx, 'NIGHT CITY', VIEW_W / 2, 36, '#e8f0ff', 'center', 2);
  // Subordinate to the title in size and in value -- a subtitle that competes
  // with the thing it is under is just a second title.
  text(ctx, 'A side scrolling experiment', VIEW_W / 2, 62, '#8f86b8', 'center', 1);

  // START used to be painted here as a pulsing plate. It is a real button now,
  // sitting over the canvas -- so it can be clicked, tabbed to and read aloud,
  // and so that entering the city is a decision rather than a stray keypress.
  ctx.restore();
}

function drawShadow() {
  const air = Math.max(0, GROUND_Y - player.y);
  const t = Math.max(0, 1 - air / 34);
  if (t <= 0) return;
  const px = Math.round(player.x - cam);

  ctx.save();
  ctx.fillStyle = '#0a0818';

  // The ambient shadow: a small dark patch directly beneath him, there whether
  // anything is lighting him or not. It is what keeps him attached to the
  // ground on an unlit stretch of pavement.
  ctx.globalAlpha = 0.34 * t;
  ctx.beginPath();
  ctx.ellipse(px, GROUND_Y + 1, 5 + 2 * t, (5 + 2 * t) * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();

  // And the cast shadow, thrown away from whatever is lighting him.
  //
  // A street lamp is overhead and to one side, so the shadow leans away from it
  // and lengthens the further off he stands -- while the light itself weakens
  // with that same distance. The two pull against each other, which is why a
  // shadow is longest and faintest at the edge of a pool of light and shortest
  // and darkest directly underneath.
  const lit = ambience.lightAt(player.x - cam);
  if (lit.amount > 0.03) {
    const away = px - lit.x;                 // which side of the light he is on
    const dir = away === 0 ? 1 : Math.sign(away);
    const reach = Math.min(1, Math.abs(away) / 34);
    const len = (6 + reach * 16) * t;
    ctx.globalAlpha = 0.40 * lit.amount * t;
    ctx.beginPath();
    ctx.ellipse(px + dir * len * 0.55, GROUND_Y + 1,
                len, Math.max(1.4, 3.2 - reach), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// One small canvas, reused. Tinting means drawing the sprite somewhere it can
// be painted over with 'source-atop', which needs its own surface -- doing it
// on the main buffer would tint everything already drawn there.
const tintBuf = document.createElement('canvas');
const tintCtx = tintBuf.getContext('2d');

/**
 * A sprite frame with light falling on it from above.
 *
 * Everything in this city responds to light except the character, who was
 * blitted raw and stayed exactly as dark under a street lamp as between two of
 * them.
 *
 * The light is applied as a vertical gradient, not a flat wash. A street lamp
 * is overhead: it catches the head and shoulders and leaves the legs in the
 * dark. Tinting the whole figure evenly turned him amber all over, which reads
 * as a recoloured sprite rather than as somebody standing under a light.
 */
const LIT_REACH = 0.5;      // fraction of his height the light gets down to

function litSprite(img, f, colour, amount) {
  tintBuf.width = f.w; tintBuf.height = f.h;
  tintCtx.imageSmoothingEnabled = false;
  tintCtx.clearRect(0, 0, f.w, f.h);
  tintCtx.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);

  const g = tintCtx.createLinearGradient(0, 0, 0, f.h * LIT_REACH);
  g.addColorStop(0, colour);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  tintCtx.globalCompositeOperation = 'source-atop';
  tintCtx.globalAlpha = amount;
  tintCtx.fillStyle = g;
  tintCtx.fillRect(0, 0, f.w, f.h);
  tintCtx.globalCompositeOperation = 'source-over';
  tintCtx.globalAlpha = 1;
  return tintBuf;
}

function drawPlayer() {
  const f = player.anim.frame;
  const sy = player.squash;
  const sx = 1 / Math.sqrt(sy);        // volume-preserving squash & stretch

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // Mirroring about a point lands a pixel at anchor+k on anchor-k-1, because a
  // pixel covers [x, x+1). Without the +1 the sprite shifts one pixel left the
  // instant he turns around, which reads as a hop.
  ctx.translate(Math.round(player.x - cam) + (player.facing < 0 ? 1 : 0),
                Math.round(player.y));
  ctx.scale(player.facing * sx, sy);
  const lit = ambience.lightAt(player.x - cam);
  if (lit.amount > 0.02) {
    ctx.drawImage(litSprite(sheet, f, lit.colour, lit.amount * 0.30),
                  -Math.round(f.ax), -Math.round(f.ay));
  } else {
    ctx.drawImage(sheet, f.x, f.y, f.w, f.h, -Math.round(f.ax), -Math.round(f.ay), f.w, f.h);
  }
  ctx.restore();
}

function drawPrompt(i) {
  const s = hotspots.state[i];
  if (s.active < 0.25 || hotspots.card !== null) return;
  const x = Math.round(HOTSPOTS[i].x - cam);
  ctx.save();
  ctx.globalAlpha = Math.min(1, (s.active - 0.25) / 0.5);
  plate(ctx, x - 6, GROUND_Y - 26 - 14, 12, 12);
  text(ctx, 'E', x, GROUND_Y - 26 - 12, '#ffd98a', 'center');
  ctx.restore();
}

/** Hard square edges, no rounding: the plate has to belong to the same art
 *  style as everything behind it. Takes a context because the debug overlay
 *  draws on the visible surface rather than the low-res buffer. */
function plate(c, x, y, w, h) {
  c.fillStyle = '#0a0818';
  c.fillRect(x, y, w, h);
  c.fillStyle = '#3a3158';
  c.fillRect(x, y, w, 1);
  c.fillRect(x, y + h - 1, w, 1);
  c.fillRect(x, y, 1, h);
  c.fillRect(x + w - 1, y, 1, h);
}

function drawCard(i) {
  const h = HOTSPOTS[i];
  const lines = wrap(h.body, 34);
  const w = 300, ch = 16 + 11 * (lines.length + 1);
  const x = (VIEW_W - w) >> 1, y = 12;
  // Not quite opaque. At 8px the text needs a third of the frame, and a solid
  // plate that size stops being a card and becomes a screen wipe -- letting the
  // skyline read faintly through keeps you in the city while you read.
  ctx.save();
  ctx.globalAlpha = 0.93;
  plate(ctx, x, y, w, ch);
  ctx.restore();
  text(ctx, h.title, x + 8, y + 8, '#ffd98a');
  lines.forEach((ln, k) => text(ctx, ln, x + 8, y + 22 + k * 11, '#e8f0ff'));
}

function drawGrid() {
  for (const layer of LAYERS) {
    const [i0, i1] = visibleTiles(layer, cam);
    ctx.fillStyle = 'rgba(255,0,255,.45)';
    for (let i = i0; i <= i1 + 1; i++) {
      ctx.fillRect(layerOffset(layer, cam) + i * TILE_W, 0, 1, VIEW_H);
    }
  }
  ctx.fillStyle = 'rgba(0,255,128,.5)';
  ctx.fillRect(0, GROUND_Y, VIEW_W, 1);
}

function drawDebug() {
  const st = ambience.stats();
  const rows = [
    `fps ${fps.toFixed(0)}  cam ${cam.toFixed(0)}  x ${player.x.toFixed(0)}`,
    `tiles ${st.tiles} cars ${st.cars} people ${pedestrians.count} signs ${[...ambience.tiles.values()].filter(t=>t.sign).length}`,
    `audio ${audio.state}  ${muted ? 'MUTED' : ''}`,
    // The direct measurement of the 90/10 target: the share of frames on which
    // anything at all changed state. Above ~15% and the city is too busy.
    `moving ${(st.motion * 100).toFixed(2)}% of screen (at rest)  amb ${STATIC ? "OFF" : "on"}`,
    LAYERS.map(l => layerOffset(l, cam)).join(' '),
  ];
  const w = 8 + 8 * Math.max(...rows.map(r => r.length));
  plate(vctx, 6, 6, w, 8 + rows.length * 10);
  rows.forEach((r, i) => text(vctx, r, 10, 10 + i * 10, '#8ad4ff'));
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function main() {
  await loadFont();
  const loaded = await Promise.all(NEEDED.map(n => loadImage('assets/' + n)));
  NEEDED.forEach((n, i) => { images[n] = loaded[i]; });
  // Optional: the skyline works without it, and gains rooftop signs with it.
  // Optional assets. Anyone in the pedestrian CAST needs their sheet here too --
  // the cast entry names the file, but nothing was fetching it.
  const optional = ['roofsign.png', 'foliage.png', 'car_5.png', 'car_6.png', 'furniture.png',
                    ...CAST_IMAGES];
  for (const opt of optional) {
    try { images[opt] = await loadImage('assets/' + opt); } catch { /* not yet */ }
  }
  sheet = images['main_character.png'];
  if (TOUCH) initTouch();
  initMenu();

  if (STATIC) setAmbience(0);
  ambience = new Ambience(LIGHTS, images, SEED, (band, dir, kind) => {
    // The siren recording is a whole drive-by with its own approach and fade,
    // so it is fired once on spawn and left to play itself out rather than
    // being tracked to the car's position frame by frame.
    if (kind === 'police') audio.one('siren');
    if (kind === 'bus') audio.one('bus');
  });
  hotspots = new Hotspots(images);
  await loadPedFrames();
  pedestrians = new Pedestrians(images, SEED);
  // Arrivals ride the ambience scheduler, so `?static=1` stops them too and
  // the AMBIENCE dial slows them along with everything else.
  ambience.sched.every(PED_INTERVAL[0], PED_INTERVAL[1], () => pedestrians.spawn(cam));

  // Start the camera settled rather than sliding in from zero.
  cam = player.x - VIEW_W * 0.5;

  let last = performance.now();
  function frame(now) {
    // Clamp dt so a backgrounded tab cannot tunnel the character through the
    // floor when it comes back.
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    tick(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Handle for driving a pose deterministically from the console: Chrome stops
  // requestAnimationFrame in a backgrounded tab.
  window.__game = { player, ambience, hotspots, pedestrians, audio, tick, get cam() { return cam; },
                    set cam(v) { cam = v; } };
}

main().catch(e => {
  document.body.insertAdjacentHTML('beforeend',
    `<pre style="color:#f88;font:12px monospace;padding:1rem">${e.message}</pre>`);
});
