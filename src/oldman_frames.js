// AUTO-GENERATED from assets/main_character.png by tools/extract_frames.py
// Run `npm run frames` after conforming a new character sheet.
// Each frame: x,y,w,h = source rect on the sheet.
//   ax,ay = anchor inside that rect. The anchor is the character's ground-contact
//   point: ay is the sole of the lowest foot, ax is a torso-registered centre line
//   solved by silhouette cross-correlation so swinging limbs don't shift the body.
export const SHEET = { src: 'assets/main_character.png' };
export const FRAMES = {
  walk: [
    { x:0, y:0, w:16, h:32, ax:7.2, ay:32 },
    { x:24, y:0, w:18, h:32, ax:9.2, ay:32 },
    { x:51, y:0, w:18, h:32, ax:9.2, ay:32 },
    { x:77, y:0, w:20, h:32, ax:9.2, ay:32 },
    { x:102, y:0, w:17, h:32, ax:8.2, ay:32 },
    { x:127, y:0, w:18, h:32, ax:10.2, ay:32 },
  ],
};
