import { Animator } from './anim.js';

// World units are LOW-RES canvas pixels: the world is 320x180 and the character
// is 32px tall. Treating him as 1.75m puts 1 metre at ~18px.
//
// Every number below is Career Quest's, converted. Those were picked in metres
// against a 410px character (1m ~= 234px) and then tuned by feel, so they are
// worth keeping: the metric values are re-multiplied by 18 rather than guessed
// again. Jump height works out at 104^2 / (2*277) = 19.5px, or 0.61 of body
// height -- the same proportion the original landed on.
export const PHYS = {
  walkSpeed: 31,        // 1.71 m/s
  runSpeed:  63,        // 3.50 m/s
  accelGround: 262,
  decelGround: 354,
  skidDecel: 538,       // turning against your own momentum
  accelAir: 146,
  decelAir: 69,
  gravity: 277,
  fallGravity: 377,     // heavier on the way down: snappier, less floaty
  lowJumpGravity: 631,  // applied when jump is released early
  jumpVel: 104,
  maxFall: 169,
  coyoteTime: 0.10,     // grace period to jump after walking off an edge
  jumpBuffer: 0.12,     // a jump pressed just before landing still fires
};

const LAND_TIME = 0.16;

export class Player {
  constructor(x, groundY) {
    this.x = x;
    this.y = groundY;
    this.groundY = groundY;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.grounded = true;
    this.anim = new Animator();
    this.anim.play('idle');

    this.coyote = 0;
    this.buffer = 0;
    this.landTimer = 0;
    this.action = null;        // 'interact' | null
    this.jumpHeld = false;

    // Squash & stretch, driven as a critically-damped spring toward 1.
    this.squash = 1;
    this.squashVel = 0;

    this.events = { land: null, jump: false, footstep: [] };
  }

  get speed() { return Math.abs(this.vx); }

  update(dt, input) {
    const ev = this.events;
    ev.land = null;
    ev.jump = false;
    ev.footstep.length = 0;

    const wasGrounded = this.grounded;
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const wantsRun = input.run;

    // --- actions -----------------------------------------------------------
    if (!this.action && input.interactPressed) this.action = 'interact';
    const acting = this.action !== null;

    // --- horizontal --------------------------------------------------------
    const topSpeed = wantsRun ? PHYS.runSpeed : PHYS.walkSpeed;
    const target = acting ? 0 : dir * topSpeed;

    if (dir !== 0 && !acting) this.facing = dir;

    let accel;
    if (!this.grounded) {
      accel = dir !== 0 ? PHYS.accelAir : PHYS.decelAir;
    } else if (dir === 0 || acting) {
      accel = PHYS.decelGround;
    } else if (dir * this.vx < 0) {
      accel = PHYS.skidDecel;         // planting a foot to turn around
    } else {
      accel = PHYS.accelGround;
    }
    // Actions plant the feet hard rather than sliding to a stop.
    if (acting && this.grounded) accel = PHYS.skidDecel;

    const delta = target - this.vx;
    const step = accel * dt;
    this.vx += Math.abs(delta) <= step ? delta : Math.sign(delta) * step;

    // --- jump --------------------------------------------------------------
    this.buffer = input.jumpPressed ? PHYS.jumpBuffer : Math.max(0, this.buffer - dt);
    this.coyote = this.grounded ? PHYS.coyoteTime : Math.max(0, this.coyote - dt);

    if (this.buffer > 0 && this.coyote > 0 && !acting) {
      this.vy = -PHYS.jumpVel;
      this.grounded = false;
      this.buffer = 0;
      this.coyote = 0;
      this.jumpHeld = true;
      ev.jump = true;
      this.kick(1.16);              // stretch on take-off
    }
    if (!input.jump) this.jumpHeld = false;

    // --- vertical ----------------------------------------------------------
    if (!this.grounded) {
      let g = PHYS.gravity;
      if (this.vy > 0) g = PHYS.fallGravity;
      else if (!this.jumpHeld) g = PHYS.lowJumpGravity;   // variable jump height
      this.vy = Math.min(PHYS.maxFall, this.vy + g * dt);
    }

    this.x += this.vx * dt;
    this.y += this.vy * dt;

    if (this.y >= this.groundY) {
      this.y = this.groundY;
      if (!wasGrounded) {
        const impact = Math.min(1, this.vy / PHYS.maxFall);
        ev.land = impact;
        this.landTimer = LAND_TIME;
        this.kick(1 - 0.26 * Math.max(0.35, impact));    // squash on landing
      }
      this.vy = 0;
      this.grounded = true;
    }

    if (this.landTimer > 0) this.landTimer -= dt;

    // --- animation ---------------------------------------------------------
    this.updateAnim(dt, dir);

    // Spring the squash back to neutral.
    const k = 260, d = 2 * Math.sqrt(k) * 0.55;
    this.squashVel += (-k * (this.squash - 1) - d * this.squashVel) * dt;
    this.squash += this.squashVel * dt;

    for (const f of this.anim.footsteps) ev.footstep.push(f);
  }

  kick(amount) {
    this.squash = amount;
    this.squashVel = 0;
  }

  updateAnim(dt, dir) {
    const a = this.anim;
    const distance = this.vx * dt;

    if (this.action) {
      a.play(this.action);
      a.update(dt, distance);
      if (a.done) this.action = null;
      return;
    }

    if (!this.grounded) {
      a.play('jump');
      // Row poses: 0 crouch, 1 launch, 2 airborne tuck, 3 land.
      // Frame 0 is an anticipation crouch and is deliberately unused: playing it
      // would mean holding the character on the ground for a beat after the jump
      // is pressed, and a responsive jump is worth more than the extra pose.
      a.manualIndex = this.vy < -20 ? 1 : 2;
      a.update(dt);
      return;
    }

    if (this.landTimer > 0) {
      a.play('jump');
      a.manualIndex = 3;
      a.update(dt);
      return;
    }

    const sp = this.speed;
    if (sp < 2 || (dir === 0 && sp < 5)) {
      a.play('idle');
    } else if (sp > PHYS.walkSpeed * 1.22) {
      a.play('run', { keepPhase: a.name === 'walk' });
    } else {
      a.play('walk', { keepPhase: a.name === 'run' });
    }
    a.update(dt, distance);
  }
}
