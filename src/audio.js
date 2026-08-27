// The soundtrack: a set of long files, each looping forever underneath the game.
//
// Music streams from <audio> elements rather than going through Web Audio. These
// are minutes long; decoding them to PCM would cost ~80MB each for no benefit,
// where streaming costs nothing. Sound effects will want the opposite -- short,
// overlapping, panned across the stereo field -- and that is Web Audio's job.
// Keeping the two apart is the conventional arrangement, not a compromise.
//
// Nothing plays until a user gesture, because browsers block audio until one.

/**
 * Every track loops by overlapping itself: the next pass starts before the
 * current one ends, so there is never a seam of silence.
 *
 * `fadeOut` is the difference between the two tracks, and it is dictated by the
 * audio rather than chosen:
 *
 *   - neon_shadows is a *song*. It fades itself out over its last five seconds
 *     (measured: -21.9 dBFS at -6s, -39.5 at -3s, -60.1 at -1s). So the outgoing
 *     pass is left completely alone -- the record's own ending does the
 *     crossfade, which is why it sounds like the song and not like an effect.
 *     fadeOut: 0.
 *
 *   - city_ambience is a *bed*. It runs at a near-constant level and stops dead
 *     (measured: -35.0 dBFS at the head, -33.9 at the tail, 6.1 dB spread across
 *     the whole body). Nothing fades it, so the outgoing pass has to be faded
 *     down over the overlap or the loop point is an audible cut.
 */
const TRACKS = [
  {
    id: 'music',
    src: 'assets/audio/neon_shadows.mp3',
    level: 0.34,        // sits under the room you are actually in
    overlap: 5.0,       // matched to the song's own fade
    fadeIn: 2.2,        // softens its cold start
    fadeOut: 0,         // the song fades itself
  },
  {
    id: 'rain',
    src: 'assets/audio/rain.mp3',
    // Loud material -- it peaks at 0 dBFS and its body sits around -20 dBFS RMS,
    // a good 12dB above the city bed. Held well down so it stays weather rather
    // than becoming the subject. The thunder still lands, just softly.
    level: 0.20,
    // The only file of the three that fades *both* ways (-91.2 dBFS at the head,
    // -99.0 at the tail), which makes it the easiest to loop: the outgoing
    // fade-out and the incoming fade-in cross each other, so neither end needs
    // touching by hand. Overlap is sized to the length of those fades.
    overlap: 4.0,
    fadeIn: 0,
    fadeOut: 0,
  },
  {
    id: 'ambience',
    src: 'assets/audio/city_ambience.mp3',
    // A quiet recording -- peak -10.9 dBFS, body around -32 dBFS RMS, roughly
    // 20dB below the music. It needs more gain than the music to sit *under*
    // the music. Tune by ear; this is the one number worth fiddling with.
    level: 0.70,
    overlap: 2.5,
    fadeIn: 3.0,
    fadeOut: 2.5,       // nothing fades it, so we must
  },
];

/**
 * One-shots. Only the siren so far.
 *
 * This one is unusual and gets to stay simple because of it: the recording is
 * already a complete drive-by, rising from -31.8 dBFS to a -17.5 dBFS peak at
 * about 12s in and receding after, and it is genuinely wide stereo. So it needs
 * no panning -- it carries its own movement -- and it must not be panned, since
 * a pre-widened file cannot be placed anyway.
 *
 * What it does need is alignment. A police car crosses the view in roughly 3.5
 * seconds and is centre-screen about 1.7s after it spawns, while the clip's peak
 * is 12s in. Starting at 10.3s puts the loudest moment of the siren on the
 * moment the car is in front of you, instead of long after it has gone.
 */
const SFX = {
  // Deliberately quiet. The file peaks at -3.6 dBFS, so this lands its peak
  // around -24 dBFS -- just under the music's average level. Present, but never
  // the thing you notice. This is the number to change if it wants to be softer.
  step: {
    src: 'assets/audio/footstep.wav',
    level: 0.10,
    from: 0,      // the recording starts on the transient, so it needs no offset
    play: 0.26,   // its full 240ms
    fade: 0,      // far too short to need one
    voices: 4,    // at a run, steps overlap their own 240ms tail
  },
  /**
   * The recording is two takes in one file, split by a half-second of true
   * silence at 10.5s: a drive-by from 0 to 10.4s that rises to a -19.4 dBFS peak
   * at 5.0s and decays away, then a longer sustained take from 11.5s to the end.
   *
   * Only the first is used. Its shape happens to fit almost exactly: a bus takes
   * about twelve seconds to cross the view and is centre-screen around six
   * seconds in, which is where the clip is already loudest -- so unlike the
   * siren this one needs no offset at all. The second take is still in the file
   * if the bus ever wants an idle while it is held at a stop.
   */
  bus: {
    src: 'assets/audio/bus.mp3',
    level: 0.38,
    from: 0,
    play: 10.4,   // the first take, stopping short of the silent gap
    fade: 1.2,
    voices: 2,
  },
  siren: {
    src: 'assets/audio/police_siren.mp3',
    level: 0.45,
    from: 10.3,   // so the clip's peak lands on the pass
    play: 6.0,    // approach, pass, and a few seconds receding
    fade: 1.5,    // ...then out, rather than trailing on for another eight
    voices: 2,    // two police cars at once is rare; a third can go unheard
  },
};

/**
 * Volume, routed through Web Audio rather than the media element.
 *
 * iOS Safari makes HTMLMediaElement.volume READ-ONLY. Assigning to it does
 * nothing whatsoever, and throws nothing either -- it just silently keeps
 * playing at full level. That is not only a dead mute button: it takes the
 * entire mix with it, so music, rain, ambience and footsteps all play at 100%
 * on top of each other instead of at their intended levels.
 *
 * A GainNode is honoured on every platform. The element still streams the file,
 * so nothing is decoded into memory; only the volume control moves into the
 * audio graph. Where Web Audio is unavailable we fall back to el.volume, which
 * is no worse than before.
 */
let actx = null;
let actxDead = false;

function context() {
  if (actx || actxDead) return actx;
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx) { actxDead = true; return null; }
  try { actx = new Ctx(); } catch { actxDead = true; }
  return actx;
}

/** Wire one element into the graph. Safe to call repeatedly; only acts once. */
function route(el) {
  if (el.gainNode !== undefined) return el.gainNode;
  const c = context();
  if (!c) { el.gainNode = null; return null; }
  try {
    const src = c.createMediaElementSource(el);
    const g = c.createGain();
    g.gain.value = 0;
    src.connect(g).connect(c.destination);
    el.volume = 1;              // wide open; the gain node does the work now
    el.gainNode = g;
  } catch {
    el.gainNode = null;         // already routed elsewhere, or unsupported
  }
  return el.gainNode;
}

function setLevel(el, v) {
  const g = el.gainNode !== undefined ? el.gainNode : route(el);
  if (g) g.gain.value = v;
  else el.volume = v;
}

/** The autoplay policy suspends a fresh context until a gesture unblocks it. */
function resume() {
  const c = context();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}


class Track {
  constructor(cfg) {
    Object.assign(this, cfg);
    this.voices = [this.makeVoice(), this.makeVoice()];
    this.active = 0;
    this.armed = false;     // a gesture has asked for it
    this.playing = false;   // ...and the browser actually accepted
    this.attempts = 0;
    this.muted = false;
    this.error = null;
    this.watchdog = 0;
    this.lastTime = -1;
  }

  makeVoice() {
    const el = new Audio(this.src);
    el.preload = 'auto';
    el.loop = false;        // handled here, so a pass can overlap its successor
    return { el, gain: 0, rate: 0, handedOver: false };
  }

  /**
   * Called from every user gesture, not just the first.
   *
   * The obvious version latches a `started` flag and returns early ever after.
   * That is a trap: play() returns a promise and it can be rejected -- by the
   * autoplay policy if the browser decided this gesture did not count, or with
   * an AbortError if the element was still loading. With a latch, one rejection
   * means silence for the entire session and no later keypress ever retries.
   *
   * So the latch is on *confirmed* playback instead, and every gesture until
   * then is another attempt -- which is what the autoplay policy wants, since it
   * grants permission on a gesture.
   */
  start() {
    if (this.playing) return;
    resume();
    this.armed = true;
    this.attempts++;
    this.play(this.voices[this.active]);
  }

  play(v) {
    // fadeIn 0 means the recording fades itself in and wants no help.
    v.gain = this.fadeIn ? 0 : 1;
    v.rate = this.fadeIn ? 1 / this.fadeIn : 0;
    v.handedOver = false;
    // Before metadata arrives this only sets the default start position, and on
    // some engines it throws. Neither should take the soundtrack down.
    try { v.el.currentTime = 0; } catch { /* not loaded yet */ }
    setLevel(v.el, 0);
    const p = v.el.play();
    if (p && p.then) {
      p.then(() => { this.playing = true; this.error = null; })
       .catch(e => { this.playing = false; this.error = e.name || String(e); });
    } else {
      this.playing = true;         // pre-promise browsers
    }
  }

  update(dt) {
    if (!this.armed) return;

    for (const v of this.voices) {
      if (v.rate) {
        v.gain = Math.min(1, Math.max(0, v.gain + v.rate * dt));
        if (v.gain === 0 || v.gain === 1) v.rate = 0;
      }
      setLevel(v.el, this.muted ? 0 : v.gain * this.level);
    }

    const cur = this.voices[this.active];
    const dur = cur.el.duration;

    // A play() that resolved is not proof of sound: an element can sit at
    // readyState 0 indefinitely without ever firing an error. Watch the clock
    // instead, so a stall reports as a stall rather than looking healthy.
    if (this.playing && !cur.el.paused) {
      if (cur.el.currentTime === this.lastTime) this.watchdog += dt;
      else { this.watchdog = 0; this.lastTime = cur.el.currentTime; }
    }

    // duration is NaN until metadata arrives.
    if (!cur.handedOver && dur > 0 && cur.el.currentTime >= dur - this.overlap) {
      cur.handedOver = true;
      // A self-fading track is left to its own ending; anything else has to be
      // taken down by hand or the loop point is a cut.
      cur.rate = this.fadeOut ? -1 / this.fadeOut : 0;
      this.active = 1 - this.active;
      this.play(this.voices[this.active]);
    }
  }

  setMuted(m) {
    this.muted = m;
    for (const v of this.voices) setLevel(v.el, m ? 0 : v.gain * this.level);
  }

  get state() {
    if (!this.armed) return 'idle';
    if (this.error) return `blocked:${this.error}(${this.attempts})`;
    if (!this.playing) return `starting(${this.attempts})`;
    const cur = this.voices[this.active].el;
    if (this.watchdog > 3) return `STALLED ${this.watchdog.toFixed(0)}s rs=${cur.readyState}`;
    if (!isFinite(cur.duration)) return 'loading';
    return `${cur.currentTime.toFixed(0)}/${cur.duration.toFixed(0)}s`;
  }
}

export class Soundtrack {
  constructor() {
    this.tracks = TRACKS.map(c => new Track(c));
    this.muted = false;
    this.shots = [];
    // Small pools, made up front: an <audio> element cannot play twice at once,
    // and building one per event would leak elements for the whole session.
    this.pools = {};
    for (const [id, cfg] of Object.entries(SFX)) {
      this.pools[id] = Array.from({ length: cfg.voices }, () => {
        const el = new Audio(cfg.src);
        el.preload = 'auto';
        return el;
      });
    }
  }

  /**
   * Fire a one-shot. Silently skipped if every voice is already busy.
   *
   * `gain` and `rate` are per-call multipliers. Both exist for footsteps: gain
   * scales with how fast the character is moving, and rate scatters the pitch,
   * because a footstep repeated at exactly one pitch stops sounding like a
   * footstep and starts sounding like a metronome.
   */
  one(id, { gain = 1, rate = 1 } = {}) {
    const cfg = SFX[id];
    if (!cfg) return;
    // Claim a voice explicitly rather than testing el.paused: a play() that the
    // browser rejects leaves the element paused, so a paused-based check would
    // hand the same element out again and again and the pool limit would mean
    // nothing.
    const el = this.pools[id].find(e => !e.busy);
    if (!el) return;
    el.busy = true;
    try { el.currentTime = cfg.from || 0; } catch { /* not loaded yet */ }
    el.playbackRate = rate;
    setLevel(el, this.muted ? 0 : cfg.level * gain);
    const p = el.play();
    if (p && p.catch) p.catch(() => { /* blocked; the game does not care */ });
    this.shots.push({ el, cfg, t: 0, gain });
  }

  /** Safe to call on every gesture; each track retries until it is really on. */
  start() { for (const t of this.tracks) t.start(); }

  update(dt) {
    for (const t of this.tracks) t.update(dt);

    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.t += dt;
      const left = s.cfg.play - s.t;
      const g = left < s.cfg.fade ? Math.max(0, left / s.cfg.fade) : 1;
      setLevel(s.el, this.muted ? 0 : g * s.cfg.level * s.gain);
      if (left <= 0) { s.el.pause(); s.el.busy = false; this.shots.splice(i, 1); }
    }
  }

  setMuted(m) {
    this.muted = m;
    for (const t of this.tracks) t.setMuted(m);
    for (const s of this.shots) setLevel(s.el, m ? 0 : s.cfg.level * s.gain);
  }

  /** True when volume is going through Web Audio rather than el.volume. */
  get routed() {
    const el = this.tracks[0] && this.tracks[0].voices[0].el;
    return !!(el && el.gainNode);
  }

  get state() {
    return (this.muted ? 'MUTED ' : '') + (this.routed ? '' : 'unrouted ') +
      this.tracks.map(t => `${t.id} ${t.state}`).join('  ') +
      (this.shots.length ? `  sfx:${this.shots.length}` : '');
  }
}
