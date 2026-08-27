// AUTO-GENERATED from assets/main_character.png by tools/extract_frames.py
// Run `npm run frames` after conforming a new character sheet.
// Each frame: x,y,w,h = source rect on the sheet.
//   ax,ay = anchor inside that rect. The anchor is the character's ground-contact
//   point: ay is the sole of the lowest foot, ax is a torso-registered centre line
//   solved by silhouette cross-correlation so swinging limbs don't shift the body.
export const SHEET = { src: 'assets/main_character.png' };
export const FRAMES = {
  walk: [
    { x:0, y:0, w:24, h:31, ax:12.2, ay:31 },
    { x:28, y:0, w:23, h:31, ax:11.2, ay:31 },
    { x:55, y:0, w:24, h:31, ax:12.2, ay:31 },
    { x:83, y:0, w:25, h:31, ax:12.2, ay:31 },
    { x:112, y:0, w:25, h:31, ax:12.2, ay:31 },
    { x:139, y:0, w:24, h:31, ax:12.2, ay:31 },
  ],
};
