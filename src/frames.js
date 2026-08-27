// AUTO-GENERATED from assets/main_character.png by tools/extract_frames.py
// Run `npm run frames` after conforming a new character sheet.
// Each frame: x,y,w,h = source rect on the sheet.
//   ax,ay = anchor inside that rect. The anchor is the character's ground-contact
//   point: ay is the sole of the lowest foot, ax is a torso-registered centre line
//   solved by silhouette cross-correlation so swinging limbs don't shift the body.
export const SHEET = { src: 'assets/main_character.png' };
export const FRAMES = {
  idle: [
    { x:6, y:0, w:11, h:30, ax:5.5, ay:30 },
    { x:30, y:0, w:11, h:30, ax:5.5, ay:30 },
    { x:54, y:0, w:11, h:30, ax:5.5, ay:30 },
    { x:78, y:0, w:11, h:30, ax:5.5, ay:30 },
  ],
  walk: [
    { x:2, y:37, w:15, h:31, ax:7.3, ay:31 },
    { x:22, y:37, w:16, h:31, ax:8.3, ay:31 },
    { x:43, y:37, w:15, h:31, ax:7.3, ay:31 },
    { x:64, y:37, w:15, h:31, ax:7.3, ay:31 },
    { x:85, y:37, w:12, h:31, ax:6.3, ay:31 },
    { x:105, y:37, w:15, h:31, ax:7.3, ay:31 },
  ],
  run: [
    { x:0, y:76, w:18, h:30, ax:9.7, ay:30 },
    { x:22, y:77, w:17, h:29, ax:7.7, ay:29 },
    { x:41, y:76, w:19, h:30, ax:9.7, ay:30 },
    { x:62, y:76, w:19, h:28, ax:9.7, ay:28 },
    { x:83, y:76, w:18, h:30, ax:8.7, ay:30 },
    { x:104, y:77, w:17, h:29, ax:8.7, ay:29 },
  ],
  jump: [
    { x:3, y:122, w:14, h:21, ax:7.9, ay:21 },
    { x:25, y:116, w:22, h:27, ax:9.9, ay:27 },
    { x:55, y:112, w:13, h:24, ax:6.9, ay:24 },
    { x:80, y:120, w:14, h:23, ax:6.9, ay:23 },
  ],
  interact: [
    { x:5, y:150, w:17, h:30, ax:9.2, ay:30 },
    { x:32, y:150, w:20, h:30, ax:9.2, ay:30 },
  ],
};
