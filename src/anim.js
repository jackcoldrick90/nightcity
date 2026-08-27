import { FRAMES } from './frames.js';

/**
 * Clip definitions.
 *
 * mode
 *   loop      cycle 0..n-1 forever
 *   pingpong  0..n-1..1 — a 4-frame idle breathes over 6 steps instead of
 *             snapping back to the start, which reads far calmer
 *   once      play through once, then hold the last frame
 *   manual    the caller picks the frame (jump, which is driven by physics)
 *
 * driven
 *   time      advance at a fixed fps
 *   distance  advance by ground distance travelled / stride, not by a fixed
 *             fps. This is what keeps locomotion from skating: cadence scales
 *             with actual speed, so accelerating, decelerating and every speed
 *             in between stay in step instead of the legs spinning at a rate
 *             unrelated to the ground.
 */
export const CLIPS = {
  idle: { row: 'idle', mode: 'pingpong', driven: 'time', fps: 7 },
  // stride = world px covered by one full pass of the row's frames, measured
  // from the art. The placeholder character's legs swing +/-5px walking and
  // +/-7px running, so the feet reach ~10px and ~14px apart at maximum split.
  // Career Quest measured its run stride at 2.18x foot separation and pulled
  // its walk in ~22% (six frames at true walking cadence is only ~5fps, which
  // reads as a stutter); the same two ratios are applied here.
  walk: { row: 'walk', mode: 'loop', driven: 'distance', stride: 16, contacts: [0, 0.5] },
  run:  { row: 'run',  mode: 'loop', driven: 'distance', stride: 30, contacts: [0, 0.5] },
  // Reaching for a door, a vending machine, a busker's hat.
  interact: { row: 'interact', mode: 'once', driven: 'time', fps: 9 },
  jump: { row: 'jump', mode: 'manual', driven: 'time' },
};

/** Number of steps in one full pass of a clip (pingpong is longer than n). */
function seqLength(clip) {
  const n = FRAMES[clip.row].length;
  return clip.mode === 'pingpong' ? Math.max(1, 2 * n - 2) : n;
}

/** Map a normalised phase in [0,1) to a frame index. */
function indexAt(clip, phase) {
  const n = FRAMES[clip.row].length;
  if (clip.mode === 'pingpong') {
    const len = seqLength(clip);
    const s = Math.min(len - 1, Math.floor(phase * len));
    return s < n ? s : len - s;
  }
  if (clip.mode === 'once') return Math.min(n - 1, Math.floor(phase * n));
  return Math.floor(phase * n) % n;
}

export class Animator {
  constructor() {
    this.name = null;
    this.clip = null;
    this.phase = 0;
    this.done = false;
    this.manualIndex = 0;
    this.footsteps = [];   // contact events emitted this frame
  }

  /**
   * Switch clips. `keepPhase` carries the cycle position across, which is what
   * keeps a walk->run transition from snapping the legs to a random pose: both
   * cycles are the same gait, so preserving phase means the stride continues.
   */
  play(name, { keepPhase = false } = {}) {
    if (this.name === name) return;
    const prevPhase = this.phase;
    this.name = name;
    this.clip = CLIPS[name];
    this.phase = keepPhase ? prevPhase : 0;
    this.done = false;
  }

  /** @param dt seconds, @param distance ground distance travelled this step */
  update(dt, distance = 0) {
    const clip = this.clip;
    if (!clip) return;
    this.footsteps.length = 0;
    if (clip.mode === 'manual') return;

    const prev = this.phase;
    if (clip.driven === 'distance') {
      this.phase += Math.abs(distance) / clip.stride;
    } else {
      this.phase += (dt * clip.fps) / seqLength(clip);
    }

    if (clip.mode === 'once') {
      if (this.phase >= 1) { this.phase = 1; this.done = true; }
    } else {
      // Report each contact phase the cycle crossed, for footstep dust.
      if (clip.contacts) {
        for (let c = Math.floor(prev); c <= Math.floor(this.phase); c++) {
          for (const t of clip.contacts) {
            const at = c + t;
            if (at > prev && at <= this.phase) this.footsteps.push(t);
          }
        }
      }
      this.phase -= Math.floor(this.phase);
    }
  }

  /** Frame index, respecting manual override. */
  get index() {
    if (!this.clip) return 0;
    if (this.clip.mode === 'manual') return this.manualIndex;
    return indexAt(this.clip, this.phase === 1 ? 0.999999 : this.phase);
  }

  get frame() {
    return FRAMES[this.clip.row][this.index];
  }
}
