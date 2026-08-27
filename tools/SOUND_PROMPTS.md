# Asking a generator for sound this engine can use

The art half of this project has `conform.py` to catch a bad generation. Audio
has no such net — a sound is either usable or it is not, and the failure modes
are not visible in a waveform. So the rules matter more here, not less.

Read this section before generating anything.

## The one thing to understand first

**ChatGPT cannot make audio files.** It will happily write you a description of
a sound, and that is not a sound. These prompts go into a *text-to-sound-effects*
generator:

- **ElevenLabs Sound Effects** (`elevenlabs.io/sound-effects`) — the obvious
  choice. Text in, WAV out, with a duration control and a loop toggle.
- **Freesound** (`freesound.org`) — real recordings, CC-licensed. Often better
  than anything generated, especially for footsteps and rain. Check the licence.

Everything below is written to be pasted as-is into the prompt box.

## Music is already handled, and is not on this list

The soundtrack is a separate system (`src/music.js`) playing
`assets/audio/neon_shadows.mp3`, and none of the prompts below concern it.

The split is deliberate. Music streams from an `<audio>` element: it is one long
file, it never overlaps itself except at the loop seam, and decoding three and a
half minutes into memory as PCM would cost ~80MB for no benefit. Effects want the
opposite — short, overlapping, and moving across the stereo field — which is Web
Audio's job. Keeping them apart is the conventional arrangement, not a compromise.

So nothing below should be musical, and nothing below should try to be a
soundtrack. The busker (12) is the single exception, and it is diegetic: someone
playing on the corner, heard from a few metres away.

## Rule 1 — mono for anything with a position

The engine places sounds in the stereo field itself. A car entering stage left
and leaving stage right is a `StereoPanner` sweeping from -1 to +1 while the
sound plays, driven by the car's actual screen position.

That only works on a **mono** source. A file that is already stereo-wide has its
own left and right baked in, and panning it just makes a wide blur lean slightly
to one side.

So: **mono for everything except the two beds.** The ambience and rain beds have
no position — they are everywhere at once — and those two should be stereo.

## Rule 2 — a loop must survive repetition

This is the gutter rule from the art side, in a different medium.

A tiling layer keeps its outer 8px empty so any tile can follow any other. A loop
has the same problem at both ends *and* in the middle:

- **The ends must meet.** No fade-in, no fade-out, no silence padding. A fade is
  an audible pulse once per loop.
- **The middle must be featureless.** This is the one people miss. A dog bark
  inside a 25-second ambience bed is not atmosphere — it is a dog barking every
  25 seconds, forever, on the beat. Beds get *texture* (traffic hum, air-con
  drone, rain). Anything with a recognisable shape — a bark, a horn, a shout, a
  siren, a melodic phrase — has to be a separate one-shot the engine can fire on
  its own schedule.

State "seamless loop, no fade in or out, even level throughout" in the prompt,
and say what must *not* be in it. Generators add a dramatic event unless told not
to, because most prompts want one.

## Rule 3 — one-shots start on the transient

The engine fires these at exact moments — footsteps come off the animator's
foot-plant events, so the sound lands when the foot does. Leading silence in the
file becomes latency, and it desynchronises from the legs.

No leading silence, and no long reverb tail either: at a run these overlap, and a
one-second tail on a footstep turns a walk into mud.

## Rule 4 — leave headroom

Normalise to about **-6 dBFS peak**. Do not compress or limit to full scale.
Everything is mixed deliberately low — this is a quiet street at night, and the
loudest thing in it should still sit under the room you are actually in. The
engine needs the dynamic range to do that.

## Format and filenames

44.1 kHz WAV. Drop them in `assets/audio/` named exactly as below — the engine
keys off these names.

```
assets/audio/ambience.wav   stereo   20-40s loop
assets/audio/rain.wav       stereo   20-40s loop
assets/audio/car.wav        mono     2-4s
assets/audio/step.wav       mono     under 0.5s
assets/audio/jump.wav       mono     under 0.5s
assets/audio/land.wav       mono     under 0.6s
assets/audio/bus_brake.wav  mono     under 1.5s
assets/audio/bus_away.wav   mono     3-5s
assets/audio/police.wav     mono     4-6s
assets/audio/sirens.wav     mono     8-12s
assets/audio/pigeons.wav    mono     1.5-3s
assets/audio/busker.wav     mono     15-30s loop
assets/audio/neon.wav       mono     5-10s loop
assets/audio/steam.wav      mono     5-10s loop
```

---

# Tier 1 — the bed

Six sounds. With only these the city is already alive; everything after this is
detail. Generate these first and stop, if you only want to do one round.

## 1. ambience.wav — the bed the whole game sits on

> Distant city ambience at night, continuous and featureless: the low hum of
> traffic several streets away on wet roads, a faint air-conditioning drone from
> nearby rooftops, and a soft wash of far-off urban noise. No close traffic, no
> car horns, no sirens, no voices, no footsteps, no music, and no single
> identifiable event of any kind. Completely even in level from start to finish,
> with no build, no swell, and no fade in or out. Seamless loop.

## 2. rain.wav — light drizzle

> Light steady drizzle falling on concrete pavement, heard from under shelter.
> Fine droplets, gentle and close, with a soft continuous patter. No thunder, no
> wind gusts, no heavy downpour, no dripping gutter, no other sound. Completely
> even in level throughout with no fade in or out. Seamless loop.

## 3. car.wav — a car passing in the near lane

> A single car passing at moderate speed on a wet city street: tyres hissing
> through surface water, a modest engine note approaching, passing close, and
> receding. Recorded from the kerb. Mono, dry, no reverb. Starts with the car
> already moving and ends as it fades away. No horn, no music, no other traffic.

## 4. step.wav — one footstep

> A single footstep on wet concrete pavement: one soft scuff of a rubber sole
> with a faint trace of surface water. Very short, dry and close, recorded
> without reverb or echo. One step only, no second step, no scraping tail.

## 5. jump.wav — pushing off

> A single short scuff of a rubber-soled shoe pushing off hard from wet concrete,
> with a faint rustle of clothing. Very short and dry, no reverb. No voice, no
> grunt, no breath, no impact — this is the launch, not the landing.

## 6. land.wav — coming down

> A person landing on wet concrete with both feet at once: a single soft, low
> thud with a slight splash of surface water. Short, dry and close, no reverb
> tail. No voice, no grunt, no clothing flap, one impact only.

---

# Tier 2 — the traffic and the birds

Five sounds, each attached to something already moving on screen. The bus ones
matter most: the bus now decelerates, holds at a shelter and pulls away, and
right now it does all of that in silence.

## 7. bus_brake.wav — the air brake

> A city bus air brake releasing: one short, sharp burst of pneumatic hiss,
> pressurised air escaping and cutting off cleanly. Under a second, dry and
> close, recorded from the pavement. No engine, no doors, no traffic, no reverb
> tail. The hiss alone.

## 8. bus_away.wav — pulling out

> A diesel city bus pulling away from a stop: the engine loading up from idle,
> revs climbing under load, one gear change, and the bus accelerating away and
> receding. Heavy and slow — this is a full-size vehicle, not a van. Mono, dry,
> recorded from the kerb. No air brakes, no doors, no other traffic.

## 9. police.wav — a police car going past

> A police car passing at speed on a city street with its siren running: a
> wailing two-tone siren approaching fast, passing very close, and receding, with
> the engine audible underneath. Urgent and close enough to be startling. Mono,
> dry, no reverb, no radio chatter, no other traffic.

## 10. sirens.wav — somewhere else in the city

> Emergency sirens several blocks away in a night city, heavily muffled by
> distance and buildings, thin and echoing between facades. Faint throughout —
> this should sound like a street you are not on. Rises slightly and fades away
> again. No close traffic, no engine, no radio chatter.

## 11. pigeons.wav — a flock going up

> A small flock of four or five pigeons taking off suddenly from a rooftop: a
> rapid burst of wing flaps and feather rustle, overlapping and slightly panicked,
> settling as they get away. Two seconds, dry and close. No cooing, no other
> birdsong, no traffic.

---

# Tier 3 — the places

Three proximity loops. The engine fades each one up as you walk toward the thing
that makes it, so they are heard before they are seen. All three are loops, so
Rule 2 applies hardest here — no events, no phrases, no shape.

## 12. busker.wav — the guitar at the corner

> A lone street busker playing slow fingerpicked acoustic guitar, an unhurried
> melancholy phrase in a minor key that circles back on itself without resolving.
> Single nylon-string guitar only — no percussion, no vocals, no backing track,
> no second instrument. Recorded from a few metres away on a quiet street.
> Consistent tempo and volume throughout, seamless loop with no fade in or out.

## 13. neon.wav — the sign buzz

> The electrical hum of an old neon sign heard from directly underneath: a steady
> low mains hum with a faint high-frequency buzz on top and an occasional soft
> crackle from the tube. Quiet and constant. No other sound, no traffic, no
> ambience behind it. Completely even throughout, seamless loop, no fade.

## 14. steam.wav — the vent in the pavement

> Steam venting from a street grate: a soft, continuous, low-pressure hiss of
> vapour escaping, close and slightly wet. No metallic clanking, no rattling
> grate, no traffic, no other sound. Completely even in level throughout,
> seamless loop with no fade in or out.
