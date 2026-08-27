// Pixel text, ported from interactivecv.
//
// Setting ctx.font and drawing straight onto the canvas lets the rasteriser
// antialias glyphs to whatever size it likes, which reads as blur against
// blocky art. So: render at the font's native 8px grid, force the result to
// 1-bit, and blit it at 1:1 into the low-res buffer.
//
// This is simpler than the original, which had to magnify the result by an
// integer afterwards. Here the buffer is already low-res, so 8px native IS the
// final size -- 40 characters across a 320px screen, magnified to 32px tall by
// the same 4x blit that scales everything else.

const GLYPH_PX = 8;
const cache = new Map();

export function fontSpec() {
  return `${GLYPH_PX}px "Press Start 2P", monospace`;
}

/** Load the face before the first frame, so no label ever flashes in the
 *  fallback. Failure is fine: the fallback goes through the same 1-bit
 *  pipeline, so it stays pixelated. */
export async function loadFont() {
  if (!document.fonts) return;
  try { await document.fonts.load(fontSpec(), 'ABC'); await document.fonts.ready; }
  catch { /* fallback is still pixelated */ }
}

function render(str, color) {
  const key = str + '|' + color;
  const hit = cache.get(key);
  if (hit) return hit;

  const probe = document.createElement('canvas').getContext('2d');
  probe.font = fontSpec();
  const w = Math.max(1, Math.ceil(probe.measureText(str).width));
  const h = GLYPH_PX + 3;

  const buf = document.createElement('canvas');
  buf.width = w; buf.height = h;
  const c = buf.getContext('2d');
  c.font = fontSpec();                 // resizing a canvas resets its state
  c.textBaseline = 'top';
  c.fillStyle = '#fff';
  c.fillText(str, 0, 1);

  // 1-bit: a pixel the rasteriser only partially covered is either on or off.
  const img = c.getImageData(0, 0, w, h);
  const px = img.data;
  const [r, g, b] = hexToRgb(color);
  for (let i = 0; i < px.length; i += 4) {
    const on = px[i + 3] > 128;
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
    px[i + 3] = on ? 255 : 0;
  }
  c.putImageData(img, 0, 0);
  cache.set(key, buf);
  return buf;
}

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function textWidth(str, scale = 1) {
  return render(str, '#ffffff').width * scale;
}

/** `scale` must be a whole number. The glyphs are already 1-bit on an 8px grid,
 *  so an integer multiple keeps every edge on the pixel grid; anything else
 *  resamples them and undoes the point of the 1-bit pass. */
export function text(ctx, str, x, y, color = '#ffffff', align = 'left', scale = 1) {
  const buf = render(str, color);
  const w = buf.width * scale;
  const dx = align === 'center' ? Math.round(x - w / 2)
           : align === 'right'  ? Math.round(x - w)
           : Math.round(x);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(buf, dx, Math.round(y), w, buf.height * scale);
  return w;
}

/** Exact wrapping. The font is monospace, so every glyph advances the same
 *  8px -- which means a panel can be sized to a fixed line count with no risk
 *  of overflow, rather than approximated and hoped for. */
export function wrap(str, maxChars) {
  const out = [];
  let line = '';
  for (const word of str.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (next.length > maxChars && line) { out.push(line); line = word; }
    else line = next;
  }
  if (line) out.push(line);
  return out;
}
