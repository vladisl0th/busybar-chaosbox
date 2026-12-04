// Reads BUSY Bar .anim files ("bicycle1" containers) back into frames, as the firmware plays them, and writes
// animated PNGs of them: for the README's pictures, which show exactly what the bar shows.
//
//   node tools/read-anim.mjs <file.anim> <section> <out.png> [seconds] [scale]

import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Frame } from "./anim.mjs";

const PIXELS_RAW = 0;
const PIXELS_RLE = 1;
const PIXELS_QOI = 2;
const MASK_NONE = 0;
const MASK_ALL = 1;
const MASK_RLE_FIRST_OFF = 2;
const MASK_RLE_FIRST_ON = 3;
const MASK_BITMAP = 4;

/** Bits, most significant first, as the firmware's bit queue reads them. */
function bitReader(bytes) {
  let at = 0;
  return (width) => {
    let v = 0;
    for (let k = 0; k < width; k++, at++) v = (v << 1) | ((bytes[at >> 3] >> (7 - (at & 7))) & 1);
    return v;
  };
}

/** Which pixels a frame sets. */
function readMask(encoding, bits, bytes, n) {
  if (encoding === MASK_NONE) return new Array(n).fill(false);
  if (encoding === MASK_ALL) return new Array(n).fill(true);
  const mask = new Array(n).fill(false);
  const read = bitReader(bytes);
  if (encoding === MASK_BITMAP) {
    for (let i = 0; i < bits; i++) mask[i] = read(1) === 1;
    return mask;
  }
  let on = encoding === MASK_RLE_FIRST_ON;
  for (let used = 0, i = 0; used < bits; on = !on) {
    let run = read(3);
    used += 3;
    if (run === 7) {
      run = read(8);
      used += 8;
    }
    mask.fill(on, i, i + run);
    i += run;
  }
  return mask;
}

/** `count` pixels' data as [r, g, b, a], from `size`-byte BGR(A) blocks. */
function readPixels(encoding, data, count, size) {
  const block = (b, i) => [b[i + 2], b[i + 1], b[i], size === 4 ? b[i + 3] : 255];
  const out = [];
  if (encoding === PIXELS_RAW) for (let i = 0; i < count; i++) out.push(block(data, i * size));
  else if (encoding === PIXELS_RLE) {
    for (let i = 0; out.length < count; ) {
      const c = data[i++];
      if (c & 0x80) {
        for (let k = 0; k < (c & 0x7f); k++, i += size) out.push(block(data, i));
      } else {
        for (let k = 0; k < c; k++) out.push(block(data, i));
        i += size;
      }
    }
  } else if (encoding === PIXELS_QOI) {
    const table = new Array(64).fill(null);
    let last = [0, 0, 0, 255];
    const hash = ([r, g, b, a]) => (r * 3 + g * 5 + b * 7 + a * 11) % 64;
    for (let i = 0; out.length < count; ) {
      const c = data[i++];
      let px;
      if (c === 0xfe) px = [data[i++], data[i++], data[i++], last[3]];
      else if (c === 0xff) px = [data[i++], data[i++], data[i++], data[i++]];
      else if (c >> 6 === 0) px = table[c];
      else if (c >> 6 === 1) px = [last[0] + ((c >> 4) & 3) - 2, last[1] + ((c >> 2) & 3) - 2, last[2] + (c & 3) - 2, last[3]];
      else if (c >> 6 === 2) {
        const dg = (c & 0x3f) - 32;
        const d = data[i++];
        px = [last[0] + dg + (d >> 4) - 8, last[1] + dg, last[2] + dg + (d & 15) - 8, last[3]];
      } else {
        for (let k = 0; k <= (c & 0x3f); k++) out.push(last);
        continue;
      }
      table[hash(px)] = px;
      last = px;
      out.push(px);
    }
  }
  return out;
}

/** An .anim file: its size, frame rate, sections ({name: [first, last]}) and every frame as the screen shows it. */
export function readAnim(buf) {
  if (buf.toString("ascii", 0, 8) !== "bicycle1") throw new Error("not a bicycle1 .anim");
  const width = buf[9];
  const height = buf[10];
  const size = buf[11] === 2 ? 4 : 3;
  const fps = buf[16];
  const sectionsLen = buf.readUInt32LE(18);
  const nSections = buf.readUInt32LE(26);
  const nFrames = buf.readUInt32LE(30);
  const sections = {};
  let at = 34;
  for (let s = 0; s < nSections; s++) {
    const end = buf.indexOf(0, at + 12);
    sections[buf.toString("utf8", at + 12, end)] = [buf.readUInt32LE(at), buf.readUInt32LE(at + 4)];
    at = end + 1;
  }
  at = 34 + sectionsLen;
  const n = width * height;
  const screen = new Uint8ClampedArray(n * 4);
  const frames = [];
  for (let f = 0; f < nFrames; f++) {
    const kind = buf[at];
    const bits = buf.readUInt16LE(at + 1);
    const dataLen = buf.readUInt16LE(at + 3);
    const maskBytes = Math.ceil(bits / 8);
    const mask = readMask(kind >> 4, bits, buf.subarray(at + 5, at + 5 + maskBytes), n);
    const count = mask.filter(Boolean).length;
    const pixels = readPixels(kind & 15, buf.subarray(at + 5 + maskBytes, at + 5 + maskBytes + dataLen), count, size);
    for (let p = 0, k = 0; p < n; p++) if (mask[p]) screen.set(pixels[k++], p * 4);
    const frame = new Frame(width, height);
    frame.data.set(screen);
    frames.push(frame);
    at += 5 + maskBytes + dataLen;
  }
  return { width, height, fps, sections, frames };
}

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

/**
 * An animated PNG of the frames at `fps`, each pixel `scale` px with a dark gap between, as LEDs look; lossless, so
 * it shows the colours the bar is sent.
 */
export function apng(frames, fps, { scale = 8, gap = 1 } = {}) {
  const W = frames[0].width * scale;
  const H = frames[0].height * scale;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(0, 4);
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("acTL", actl)];
  let seq = 0;
  frames.forEach((f, n) => {
    const raw = Buffer.alloc((W * 3 + 1) * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (x % scale < gap || y % scale < gap) continue;
        const [r, g, b, a] = f.get(Math.floor(x / scale), Math.floor(y / scale));
        const q = y * (W * 3 + 1) + 1 + x * 3;
        raw[q] = (r * a) / 255;
        raw[q + 1] = (g * a) / 255;
        raw[q + 2] = (b * a) / 255;
      }
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(W, 4);
    fctl.writeUInt32BE(H, 8);
    fctl.writeUInt16BE(1, 20);
    fctl.writeUInt16BE(fps, 22);
    parts.push(chunk("fcTL", fctl));
    const data = deflateSync(raw, { level: 9 });
    if (n === 0) parts.push(chunk("IDAT", data));
    else {
      const s = Buffer.alloc(4);
      s.writeUInt32BE(seq++);
      parts.push(chunk("fdAT", Buffer.concat([s, data])));
    }
  });
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

if (import.meta.main) {
  const [file, section, out, seconds = "4", scale = "8"] = process.argv.slice(2);
  const anim = readAnim(readFileSync(file));
  const [first, last] = anim.sections[section] ?? [0, anim.frames.length - 1];
  const frames = anim.frames.slice(first, Math.min(last + 1, first + Number(seconds) * anim.fps));
  writeFileSync(out, apng(frames, anim.fps, { scale: Number(scale) }));
  console.log(`${out}: ${frames.length} frames of ${Object.keys(anim.sections).length} sections`);
}
