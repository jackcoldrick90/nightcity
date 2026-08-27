// AUTO-GENERATED from assets/main_character.png by tools/extract_frames.py
// Run `npm run frames` after conforming a new character sheet.
// Each frame: x,y,w,h = source rect on the sheet.
//   ax,ay = anchor inside that rect. The anchor is the character's ground-contact
//   point: ay is the sole of the lowest foot, ax is a torso-registered centre line
//   solved by silhouette cross-correlation so swinging limbs don't shift the body.
export const SHEET = { src: 'assets/main_character.png' };
export const FRAMES = {
  idle: [
    { x:8, y:0, w:10, h:30, ax:5.1, ay:30 },
    { x:34, y:0, w:10, h:30, ax:5.1, ay:30 },
    { x:59, y:0, w:10, h:30, ax:5.1, ay:30 },
    { x:85, y:0, w:11, h:30, ax:5.1, ay:30 },
  ],
  walk: [
    { x:2, y:37, w:15, h:30, ax:8.3, ay:30 },
    { x:20, y:37, w:15, h:30, ax:8.3, ay:30 },
    { x:40, y:37, w:15, h:30, ax:6.3, ay:30 },
    { x:57, y:37, w:16, h:30, ax:8.3, ay:30 },
    { x:76, y:37, w:15, h:30, ax:7.3, ay:30 },
    { x:95, y:37, w:12, h:30, ax:5.3, ay:30 },
  ],
  run: [
    { x:0, y:75, w:17, h:27, ax:8.2, ay:27 },
    { x:17, y:75, w:19, h:27, ax:10.2, ay:27 },
    { x:37, y:75, w:17, h:27, ax:8.2, ay:27 },
    { x:56, y:75, w:17, h:27, ax:8.2, ay:27 },
    { x:72, y:75, w:18, h:27, ax:8.2, ay:27 },
    { x:91, y:76, w:17, h:26, ax:9.2, ay:26 },
  ],
  jump: [
    { x:6, y:115, w:14, h:19, ax:7.2, ay:19 },
    { x:31, y:108, w:15, h:26, ax:7.2, ay:26 },
    { x:59, y:106, w:12, h:18, ax:6.2, ay:18 },
    { x:85, y:115, w:15, h:19, ax:7.2, ay:19 },
  ],
  interact: [
    { x:7, y:137, w:15, h:27, ax:8.0, ay:27 },
    { x:33, y:137, w:17, h:27, ax:8.0, ay:27 },
  ],
};
