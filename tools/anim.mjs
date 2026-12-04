// Writes BUSY Bar .anim files ("bicycle1" containers) and PNG previews, with no dependencies.
//
// The format is the firmware's (lib/anim_file/anim_file_format.h): a header, a table of named sections, then the
// frames. Each frame is a mask of the pixels it sets and those pixels' data; pixels outside the mask keep what the
// frame before left on screen. So a frame can carry only what changed since the one before it, and its pixels can be
// run-length or QOI-like encoded. Every frame here is encoded every way the firmware reads and the smallest is kept:
// exactly the frames given, or (`margin`) each pixel shown as whichever colour within a margin of its own is cheapest
// to encode, the margin below what the eye can see on the bar (UNSEEN). Key frames (`keys`: each section's first) carry every
// pixel, so a section can start whatever was on screen before it.

import { deflateSync } from "node:zlib";

const SIGNATURE = Buffer.from("bicycle1", "ascii");
const COLOR_BGR888 = 0;
const COLOR_BGRA8888 = 2;
const PIXELS_RAW = 0;
const PIXELS_RLE = 1;
const PIXELS_QOI = 2;
const MASK_NONE = 0;
const MASK_ALL = 1;
const MASK_RLE_FIRST_OFF = 2;
const MASK_RLE_FIRST_ON = 3;
const MASK_BITMAP = 4;

/** A frame: width × height RGBA pixels, row by row. */
export class Frame {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  /** Sets one pixel; off-frame pixels are ignored. `a` is 0–255. Paints over what is there, blending by alpha. */
  set(x, y, [r, g, b], a = 255) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || a <= 0) return;
    const i = (y * this.width + x) * 4;
    const da = this.data[i + 3] / 255;
    const sa = Math.min(255, a) / 255;
    const oa = sa + da * (1 - sa);
    for (let c = 0; c < 3; c++) {
      this.data[i + c] = oa === 0 ? 0 : ([r, g, b][c] * sa + this.data[i + c] * da * (1 - sa)) / oa;
    }
    this.data[i + 3] = oa * 255;
  }

  get(x, y) {
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
}

/** Run-length encoding of `size`-byte blocks, as lib/toolbox/rle_encode: n < 128 repeats one block, 0x80|n copies n. */
function rle(src, size) {
  const blocks = src.length / size;
  const same = (a, b) => src.compare(src, b * size, b * size + size, a * size, a * size + size) === 0;
  const out = [];
  let i = 0;
  while (i < blocks) {
    let run = 1;
    while (i + run < blocks && run < 127 && same(i, i + run)) run++;
    if (run >= 3) {
      out.push(Buffer.from([run]), src.subarray(i * size, i * size + size));
      i += run;
      continue;
    }
    // Copy blocks verbatim up to the next run of three.
    let n = 0;
    while (i + n < blocks && n < 127) {
      if (i + n + 2 < blocks && same(i + n, i + n + 1) && same(i + n, i + n + 2)) break;
      n++;
    }
    out.push(Buffer.from([0x80 | n]), src.subarray(i * size, (i + n) * size));
    i += n;
  }
  return Buffer.concat(out);
}

/**
 * QOI-like encoding (no header or footer), exactly as the firmware decodes it: a 64-entry table of recent pixels,
 * small differences from the last pixel, and runs of up to 62. `pixels` are [r, g, b, a] each, and each may be shown
 * as any colour from `lo` to `hi` (channel by channel; alpha exactly): of the colours in range, the cheapest to encode
 * is taken, and of those the nearest the pixel's own. Returns the bytes and the colours they decode to.
 */
function qoi(pixels, lo, hi) {
  const out = [];
  const shown = [];
  const table = new Array(64).fill(null);
  let last = [0, 0, 0, 255];
  let run = 0;
  const hash = ([r, g, b, a]) => (r * 3 + g * 5 + b * 7 + a * 11) % 64;
  for (let k = 0; k < pixels.length; k++) {
    const px = pixels[k];
    const [l, h] = [lo[k], hi[k]];
    const fits = (c) => c[3] === px[3] && c[0] >= l[0] && c[0] <= h[0] && c[1] >= l[1] && c[1] <= h[1] && c[2] >= l[2] && c[2] <= h[2];
    if (fits(last)) {
      run++;
      if (run === 62) {
        out.push(0xc0 | (run - 1));
        run = 0;
      }
      shown.push(last);
      continue;
    }
    if (run > 0) {
      out.push(0xc0 | (run - 1));
      run = 0;
    }
    let next = null;
    const at = table.findIndex((c) => c && fits(c));
    if (at >= 0) {
      out.push(at);
      next = table[at];
    } else if (px[3] === last[3]) {
      // Channel c stepped from the last pixel by dlo..dhi, in range, nearest the pixel's own; null if none is.
      const step = (c, dlo, dhi) => {
        const from = Math.max(l[c], last[c] + dlo);
        const to = Math.min(h[c], last[c] + dhi);
        return from > to ? null : Math.min(to, Math.max(from, px[c]));
      };
      const [r, g, b] = [step(0, -2, 1), step(1, -2, 1), step(2, -2, 1)];
      if (r !== null && g !== null && b !== null) {
        out.push(0x40 | ((r - last[0] + 2) << 4) | ((g - last[1] + 2) << 2) | (b - last[2] + 2));
        next = [r, g, b, px[3]];
      } else {
        // Green by -32..31, red and blue by green's step -8..7: green nearest the pixel's own first.
        const greens = [];
        for (let v = l[1]; v <= h[1]; v++) greens.push(v);
        greens.sort((x, y) => Math.abs(x - px[1]) - Math.abs(y - px[1]));
        for (const g of greens) {
          const dg = g - last[1];
          if (dg < -32 || dg > 31) continue;
          const [r, b] = [step(0, dg - 8, dg + 7), step(2, dg - 8, dg + 7)];
          if (r === null || b === null) continue;
          out.push(0x80 | (dg + 32), ((r - last[0] - dg + 8) << 4) | (b - last[2] - dg + 8));
          next = [r, g, b, px[3]];
          break;
        }
      }
    }
    if (!next) {
      next = px;
      if (px[3] === last[3]) out.push(0xfe, px[0], px[1], px[2]);
      else out.push(0xff, px[0], px[1], px[2], px[3]);
    }
    table[hash(next)] = next;
    last = next;
    shown.push(next);
  }
  if (run > 0) out.push(0xc0 | (run - 1));
  return [Buffer.from(out), shown];
}

/** Bits, most significant first, as the firmware's bit queue reads them. */
class Bits {
  constructor() {
    this.bytes = [];
    this.length = 0;
  }
  put(value, width) {
    for (let k = width - 1; k >= 0; k--) {
      if (this.length % 8 === 0) this.bytes.push(0);
      if ((value >> k) & 1) this.bytes[this.bytes.length - 1] |= 0x80 >> this.length % 8;
      this.length++;
    }
  }
}

/** A mask (one boolean a pixel) as runs: 3-bit lengths, 7 marking an 8-bit one; returns [encoding, bits]. */
function maskRuns(mask) {
  const bits = new Bits();
  let end = mask.lastIndexOf(true) + 1;
  let on = mask[0];
  const first = on ? MASK_RLE_FIRST_ON : MASK_RLE_FIRST_OFF;
  for (let i = 0; i < end; ) {
    let n = 0;
    while (i + n < end && mask[i + n] === on && n < 255) n++;
    if (n < 7) bits.put(n, 3);
    else {
      bits.put(7, 3);
      bits.put(n, 8);
    }
    i += n;
    on = !on;
  }
  return [first, bits];
}

/** A mask as a bitmap, up to its last pixel set. */
function maskBitmap(mask) {
  const bits = new Bits();
  const end = mask.lastIndexOf(true) + 1;
  for (let i = 0; i < end; i++) bits.put(mask[i] ? 1 : 0, 1);
  return [MASK_BITMAP, bits];
}

/** The smallest encoding of these pixels' data: raw, run-length (both exact) or QOI-like (in range); and what it shows. */
function encodePixels(pixels, size, lo, hi) {
  const raw = Buffer.alloc(pixels.length * size);
  pixels.forEach(([r, g, b, a], i) => raw.set(size === 4 ? [b, g, r, a] : [b, g, r], i * size));
  const options = [[PIXELS_RAW, raw, pixels], [PIXELS_RLE, rle(raw, size), pixels], [PIXELS_QOI, ...qoi(pixels, lo, hi)]];
  return options.reduce((best, o) => (o[1].length < best[1].length ? o : best));
}

/**
 * One frame, the smallest way: every pixel, or (given what is on screen before it) only those whose colour there is
 * out of their range; each shown as any colour in its range (`margin`).
 */
function encodeFrame(frame, before, size, margin) {
  const n = frame.width * frame.height;
  const px = (f, i) => [f.data[i * 4], f.data[i * 4 + 1], f.data[i * 4 + 2], f.data[i * 4 + 3]];
  const all = Array.from({ length: n }, (_, i) => px(frame, i));
  const lo = all.map((p) => p.map((v, c) => (c === 3 ? v : Math.max(0, v - margin(v)))));
  const hi = all.map((p) => p.map((v, c) => (c === 3 ? v : Math.min(255, v + margin(v)))));
  const candidates = [];
  const pack = (maskEncoding, bits, mask) => {
    const pick = (list) => (mask ? list.filter((_, i) => mask[i]) : list);
    const pixels = pick(all);
    const [pixelEncoding, data, shown] = pixels.length ? encodePixels(pixels, size, pick(lo), pick(hi)) : [PIXELS_RAW, Buffer.alloc(0), []];
    const head = Buffer.alloc(5);
    head.writeUInt8(pixelEncoding | (maskEncoding << 4), 0);
    head.writeUInt16LE(bits ? bits.length : 0, 1);
    head.writeUInt16LE(data.length, 3);
    candidates.push({ bytes: Buffer.concat([head, Buffer.from(bits ? bits.bytes : []), data]), maskBits: bits ? bits.length : 0, pixelBytes: data.length, mask, shown });
  };
  pack(MASK_ALL, null, null);
  if (before) {
    const changed = all.map((p, i) => p.some((v, c) => before[i * 4 + c] < lo[i][c] || before[i * 4 + c] > hi[i][c]));
    if (!changed.includes(true)) pack(MASK_NONE, null, changed);
    else {
      // Unchanged pixels in short gaps between changed ones can be sent again for a simpler mask.
      for (const gap of [0, 2, 5, 12]) {
        const mask = changed.slice();
        for (let i = 0; i < n; ) {
          if (mask[i]) {
            i++;
            continue;
          }
          let j = i;
          while (j < n && !mask[j]) j++;
          if (i > 0 && j < n && j - i <= gap) mask.fill(true, i, j);
          i = j;
        }
        for (const [encoding, bits] of [maskRuns(mask), maskBitmap(mask)]) pack(encoding, bits, mask);
      }
    }
  }
  return candidates.reduce((best, c) => (c.bytes.length < best.bytes.length ? c : best));
}

/**
 * QOI-like encoding of pixels shown exactly, as packed 0xAARRGGBB numbers: the same bytes as `qoi` gives when each
 * pixel's range is the pixel alone, without its arrays, for the build's speed.
 */
function qoiExact(px) {
  const out = new Uint8Array(px.length * 5 + 1);
  let n = 0;
  const table = new Uint32Array(64);
  const filled = new Uint8Array(64);
  let last = 0xff000000;
  let run = 0;
  for (let k = 0; k < px.length; k++) {
    const p = px[k];
    if (p === last) {
      run++;
      if (run === 62) {
        out[n++] = 0xc0 | (run - 1);
        run = 0;
      }
      continue;
    }
    if (run > 0) {
      out[n++] = 0xc0 | (run - 1);
      run = 0;
    }
    const [a, r, g, b] = [p >>> 24, (p >>> 16) & 0xff, (p >>> 8) & 0xff, p & 0xff];
    const h = (r * 3 + g * 5 + b * 7 + a * 11) % 64;
    if (filled[h] && table[h] === p) out[n++] = h;
    else if (a === last >>> 24) {
      const dr = r - ((last >>> 16) & 0xff);
      const dg = g - ((last >>> 8) & 0xff);
      const db = b - (last & 0xff);
      if (dr >= -2 && dr <= 1 && dg >= -2 && dg <= 1 && db >= -2 && db <= 1) out[n++] = 0x40 | ((dr + 2) << 4) | ((dg + 2) << 2) | (db + 2);
      else if (dg >= -32 && dg <= 31 && dr - dg >= -8 && dr - dg <= 7 && db - dg >= -8 && db - dg <= 7) {
        out[n++] = 0x80 | (dg + 32);
        out[n++] = ((dr - dg + 8) << 4) | (db - dg + 8);
      } else {
        out[n++] = 0xfe;
        out[n++] = r;
        out[n++] = g;
        out[n++] = b;
      }
    } else {
      out[n++] = 0xff;
      out[n++] = r;
      out[n++] = g;
      out[n++] = b;
      out[n++] = a;
    }
    table[h] = p;
    filled[h] = 1;
    last = p;
  }
  if (run > 0) out[n++] = 0xc0 | (run - 1);
  return Buffer.from(out.subarray(0, n));
}

/** The smallest encoding of these packed pixels, shown exactly: raw, run-length or QOI-like, in that order on a tie. */
function encodePixelsExact(px, size) {
  const raw = Buffer.alloc(px.length * size);
  for (let i = 0; i < px.length; i++) {
    const p = px[i];
    raw[i * size] = p & 0xff;
    raw[i * size + 1] = (p >>> 8) & 0xff;
    raw[i * size + 2] = (p >>> 16) & 0xff;
    if (size === 4) raw[i * size + 3] = p >>> 24;
  }
  let best = [PIXELS_RAW, raw];
  for (const option of [[PIXELS_RLE, rle(raw, size)], [PIXELS_QOI, qoiExact(px)]]) if (option[1].length < best[1].length) best = option;
  return best;
}

/**
 * One frame shown exactly, the smallest way: the same choice `encodeFrame` makes with no margin, in the same order (so
 * the same bytes), but each mask's pixels encoded once for both its encodings, and masks that come out the same as an
 * earlier one skipped.
 */
function encodeFrameExact(frame, before, size) {
  const n = frame.width * frame.height;
  const d = frame.data;
  const px = new Uint32Array(n);
  for (let i = 0; i < n; i++) px[i] = ((d[i * 4 + 3] << 24) | (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]) >>> 0;
  let best = null;
  const consider = (maskEncoding, bits, mask, [pixelEncoding, data]) => {
    const length = 5 + (bits ? bits.bytes.length : 0) + data.length;
    if (!best || length < best.length) best = { maskEncoding, bits, mask, pixelEncoding, data, length };
  };
  consider(MASK_ALL, null, null, encodePixelsExact(px, size));
  if (before) {
    const changed = new Array(n);
    let any = false;
    for (let i = 0; i < n; i++) {
      changed[i] = before[i * 4] !== d[i * 4] || before[i * 4 + 1] !== d[i * 4 + 1] || before[i * 4 + 2] !== d[i * 4 + 2] || before[i * 4 + 3] !== d[i * 4 + 3];
      any ||= changed[i];
    }
    if (!any) consider(MASK_NONE, null, changed, [PIXELS_RAW, Buffer.alloc(0)]);
    else {
      const seen = [];
      for (const gap of [0, 2, 5, 12]) {
        const mask = changed.slice();
        for (let i = 0; i < n; ) {
          if (mask[i]) {
            i++;
            continue;
          }
          let j = i;
          while (j < n && !mask[j]) j++;
          if (i > 0 && j < n && j - i <= gap) mask.fill(true, i, j);
          i = j;
        }
        if (seen.some((m) => m.every((v, i) => v === mask[i]))) continue;
        seen.push(mask);
        const pixels = px.filter((_, i) => mask[i]);
        const data = encodePixelsExact(pixels, size);
        for (const [encoding, bits] of [maskRuns(mask), maskBitmap(mask)]) consider(encoding, bits, mask, data);
      }
    }
  }
  const head = Buffer.alloc(5);
  head.writeUInt8(best.pixelEncoding | (best.maskEncoding << 4), 0);
  head.writeUInt16LE(best.bits ? best.bits.length : 0, 1);
  head.writeUInt16LE(best.data.length, 3);
  return { bytes: Buffer.concat([head, Buffer.from(best.bits ? best.bits.bytes : []), best.data]), maskBits: best.bits ? best.bits.length : 0, pixelBytes: best.data.length, mask: best.mask };
}

/**
 * How far a shown colour may be from the frame's, per channel, for the difference to stay below what the eye can see
 * on the bar. Bright, one level of 255 is under half a step of CIE lightness after the bar's gamma (2.5–2.8), so two
 * levels pass unseen from 128 up, one from 48. Dark, none: in a dark room the eye adapts to the LEDs' own dim light,
 * and a pixel barely on is plainly not off, nor a dim one a level brighter (Hearth's smoke on black showed it), so
 * dark pixels are shown exactly. No error builds up: each frame is compared with what is on screen, not with the
 * frame before.
 */
export const UNSEEN = (v) => (v < 48 ? 0 : v < 128 ? 1 : 2);
export const LOSSLESS = () => 0;

/**
 * Builds an .anim file. `sections` maps a name to [first, last] frame, both inclusive; "default", the whole
 * animation, is added first, as the firmware expects. Every section's first frame is a key frame.
 *
 * `margin`: how far (levels of 255, given the frame's) a shown channel may be from the frame's; LOSSLESS by default,
 * UNSEEN below what the eye can see on the bar.
 */
export function encodeAnim(frames, fps, sections, { margin = LOSSLESS } = {}) {
  const { width, height } = frames[0];
  const all = [["default", 0, frames.length - 1], ...Object.entries(sections).map(([n, [s, e]]) => [n, s, e])];
  const keys = new Set(all.map(([, start]) => start));
  const opaque = frames.every((f) => f.data.every((v, i) => i % 4 !== 3 || v === 255));
  const size = opaque ? 3 : 4;
  const screen = new Uint8ClampedArray(width * height * 4);
  const coded = frames.map((f, i) => {
    const before = keys.has(i) ? null : screen;
    // Shown exactly, the frame's own pixels go on screen; within a margin, those the encoding chose.
    const c = margin === LOSSLESS ? encodeFrameExact(f, before, size) : encodeFrame(f, before, size, margin);
    let k = 0;
    for (let p = 0; p < width * height; p++) {
      if (c.mask && !c.mask[p]) continue;
      screen.set(c.shown ? c.shown[k++] : f.data.subarray(p * 4, p * 4 + 4), p * 4);
    }
    return c;
  });
  const encoded = coded.map((c) => c.bytes);

  const sectionsLen = all.reduce((sum, [name]) => sum + 12 + Buffer.byteLength(name) + 1, 0);
  const offsets = [];
  let offset = 34 + sectionsLen;
  for (const f of encoded) {
    offsets.push(offset);
    offset += f.length;
  }

  const header = Buffer.alloc(34);
  SIGNATURE.copy(header, 0);
  header.writeUInt8(0, 8); // flags
  header.writeUInt8(width, 9);
  header.writeUInt8(height, 10);
  header.writeUInt8(opaque ? COLOR_BGR888 : COLOR_BGRA8888, 11);
  header.writeUInt16LE(Math.max(...coded.map((c) => c.maskBits)), 12); // longest mask, in bits
  header.writeUInt16LE(Math.max(...coded.map((c) => c.pixelBytes)), 14); // longest pixel data
  header.writeUInt8(fps, 16);
  header.writeUInt8(0, 17);
  header.writeUInt32LE(sectionsLen, 18);
  header.writeUInt32LE(encoded.reduce((s, f) => s + f.length, 0), 22);
  header.writeUInt32LE(all.length, 26);
  header.writeUInt32LE(encoded.length, 30);

  const table = all.map(([name, start, end]) => {
    if (start < 0 || end >= frames.length || start > end) throw new Error(`section ${name}: bad range ${start}..${end}`);
    const b = Buffer.alloc(12);
    b.writeUInt32LE(start, 0);
    b.writeUInt32LE(end, 4);
    b.writeUInt32LE(offsets[start], 8);
    return Buffer.concat([b, Buffer.from(name, "utf8"), Buffer.from([0])]);
  });
  return Buffer.concat([header, ...table, ...encoded]);
}

// ---- PNG previews ------------------------------------------------------------------------------------------------

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (b) => {
  let c = -1;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** A contact sheet: the frames in a grid of `cols`, each pixel `scale` px, on black, as an LED screen would show. */
/** A frame as a PNG of its own size, with its alpha (8 bits a channel, RGBA): for icons and screenshots. */
export function png(frame) {
  const { width, height, data } = frame;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function previewPng(frames, { scale = 6, cols = 4 } = {}) {
  const fw = frames[0].width * scale + scale;
  const fh = frames[0].height * scale + scale;
  const rows = Math.ceil(frames.length / cols);
  const W = fw * cols;
  const H = fh * rows;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  frames.forEach((f, n) => {
    const ox = (n % cols) * fw;
    const oy = Math.floor(n / cols) * fh;
    for (let y = 0; y < f.height * scale; y++) {
      for (let x = 0; x < f.width * scale; x++) {
        const [r, g, b, a] = f.get(Math.floor(x / scale), Math.floor(y / scale));
        const edge = x % scale === 0 || y % scale === 0;
        const q = (oy + y) * (W * 3 + 1) + 1 + (ox + x) * 3;
        const k = edge ? 0.25 : a / 255;
        raw[q] = r * k;
        raw[q + 1] = g * k;
        raw[q + 2] = b * k;
      }
    }
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
