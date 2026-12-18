// Step 2b.1: decide what an uploaded file really is from its bytes, never from its name or the
// browser's MIME type. Audio duration comes from the container's own structure (WAV chunk sizes,
// FLAC STREAMINFO, or walking every MP3 frame), so a renamed or truncated file is refused.
// Images are checked the same way and have embedded metadata (EXIF, GPS, text, XMP) removed.

export const AUDIO_LIMITS = { maxBytes: 60 * 1024 * 1024, minMs: 5_000, maxMs: 20 * 60_000 } as const;
export const IMAGE_LIMITS = { maxBytes: 5 * 1024 * 1024, minSide: 200, maxSide: 6000 } as const;

export type AudioFormat = 'wav' | 'mp3' | 'flac';
export type ImageFormat = 'png' | 'jpeg' | 'webp';
export const AUDIO_MIME: Record<AudioFormat, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac' };
export const IMAGE_MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
export const EXTENSION: Record<AudioFormat | ImageFormat, string> = { wav: 'wav', mp3: 'mp3', flac: 'flac', png: 'png', jpeg: 'jpg', webp: 'webp' };

export type AudioInfo = { format: AudioFormat; durationMs: number; sampleRate: number; channels: number };
export type ImageInfo = { format: ImageFormat; width: number; height: number; data: Buffer };
export type Inspection<T> = { ok: true; info: T } | { ok: false; reason: string };
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const ascii = (b: Buffer, start: number, end: number) => start >= 0 && end <= b.length ? b.toString('latin1', start, end) : '';

// ---------- Audio ----------

function wav(b: Buffer): Inspection<AudioInfo> {
  const riffEnd = 8 + b.readUInt32LE(4);
  if (riffEnd > b.length + 1) return fail('The WAV file is incomplete.');
  let format: { tag: number; channels: number; sampleRate: number; byteRate: number; blockAlign: number; bits: number } | null = null;
  let dataSize = -1;
  for (let at = 12; at + 8 <= Math.min(riffEnd, b.length);) {
    const id = ascii(b, at, at + 4), size = b.readUInt32LE(at + 4), body = at + 8;
    if (body + size > b.length) return fail('The WAV file is incomplete.');
    if (id === 'fmt ') {
      if (size < 16) return fail('The WAV format block is invalid.');
      let tag = b.readUInt16LE(body);
      if (tag === 0xfffe && size >= 40) tag = b.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE: the sub-format's first two bytes
      format = { tag, channels: b.readUInt16LE(body + 2), sampleRate: b.readUInt32LE(body + 4), byteRate: b.readUInt32LE(body + 8), blockAlign: b.readUInt16LE(body + 12), bits: b.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!format) return fail('The WAV file has audio before its format block.');
      dataSize = size;
      break;
    }
    at = body + size + (size & 1);
  }
  if (!format || dataSize < 0) return fail('The WAV file has no audio data.');
  const { tag, channels, sampleRate, byteRate, blockAlign, bits } = format;
  const pcm = tag === 1 && [8, 16, 24, 32].includes(bits), float = tag === 3 && [32, 64].includes(bits);
  if (!pcm && !float) return fail('Only uncompressed PCM or floating-point WAV is supported.');
  if (channels < 1 || channels > 8 || sampleRate < 8000 || sampleRate > 192_000 || blockAlign !== channels * bits / 8 || byteRate !== sampleRate * blockAlign) return fail('The WAV format block is inconsistent.');
  if (dataSize === 0) return fail('The WAV file has no audio data.');
  return { ok: true, info: { format: 'wav', durationMs: Math.round((dataSize / byteRate) * 1000), sampleRate, channels } };
}

function flac(b: Buffer): Inspection<AudioInfo> {
  let at = 4, first = true, info: AudioInfo | null = null;
  for (let blocks = 0; ; blocks++) {
    if (at + 4 > b.length || blocks > 1000) return fail('The FLAC file is incomplete.');
    const header = b[at]!, type = header & 0x7f, last = (header & 0x80) !== 0, length = b.readUIntBE(at + 1, 3), body = at + 4;
    if (type === 127 || body + length > b.length) return fail('The FLAC metadata is invalid.');
    if (first) {
      if (type !== 0 || length !== 34) return fail('The FLAC file must start with stream information.');
      const packed = b.readUInt32BE(body + 10);
      const sampleRate = packed >>> 12, channels = ((packed >>> 9) & 7) + 1, bits = ((packed >>> 4) & 31) + 1;
      const samples = (packed & 0xf) * 2 ** 32 + b.readUInt32BE(body + 14);
      if (sampleRate < 8000 || sampleRate > 384_000 || bits < 4 || b.readUInt16BE(body) < 16) return fail('The FLAC stream information is invalid.');
      if (samples === 0) return fail('The FLAC file does not state its length.');
      info = { format: 'flac', durationMs: Math.round((samples / sampleRate) * 1000), sampleRate, channels };
      first = false;
    }
    at = body + length;
    if (last) break;
  }
  // The first audio frame must follow the metadata (14-bit sync code 0b11111111111110).
  if (!flacFrame(b, at)) return fail('The FLAC file has no audio frames.');
  // STREAMINFO states the intended length; the last frame header shows how much is really there.
  // A file cut short ends before its stated last sample.
  const maxBlock = b.readUInt16BE(8 + 2), total = Math.round((info!.durationMs / 1000) * info!.sampleRate);
  for (let end = b.length - 4; end >= at; end--) {
    const frame = b[end] === 0xff ? flacFrame(b, end) : null;
    if (!frame) continue;
    const reached = (frame.variable ? frame.number : frame.number * maxBlock) + frame.blockSize;
    if (reached + 1 < total) return fail('The FLAC file is incomplete.');
    return { ok: true, info: info! };
  }
  return fail('The FLAC file has no audio frames.');
}

// A FLAC frame header, accepted only if its CRC-8 matches, so random bytes are not mistaken for one.
function flacFrame(b: Buffer, at: number): { number: number; blockSize: number; variable: boolean } | null {
  if (at + 6 > b.length || b[at] !== 0xff || (b[at + 1]! & 0xfe) !== 0xf8) return null;
  const variable = (b[at + 1]! & 1) === 1, sizeCode = b[at + 2]! >> 4, rateCode = b[at + 2]! & 0xf;
  if (sizeCode === 0 || rateCode === 0xf || (b[at + 3]! >> 4) > 10 || (b[at + 3]! & 1)) return null;
  // UTF-8-style coded frame or sample number.
  let i = at + 4, lead = b[i]!, extra = 0, number = 0;
  if (lead < 0x80) number = lead;
  else { for (let mask = 0x40; lead & mask && extra < 6; mask >>= 1) extra++; if (extra === 0 || extra === 6 && lead === 0xff) return null; number = lead & (0x3f >> extra); }
  for (let k = 0; k < extra; k++) { const byte = b[++i]; if (byte === undefined || (byte & 0xc0) !== 0x80) return null; number = number * 64 + (byte & 0x3f); }
  i++;
  let blockSize: number;
  if (sizeCode === 1) blockSize = 192;
  else if (sizeCode <= 5) blockSize = 576 << (sizeCode - 2);
  else if (sizeCode === 6) { if (i >= b.length) return null; blockSize = b[i]! + 1; i += 1; }
  else if (sizeCode === 7) { if (i + 2 > b.length) return null; blockSize = b.readUInt16BE(i) + 1; i += 2; }
  else blockSize = 256 << (sizeCode - 8);
  if (rateCode === 0xc) i += 1; else if (rateCode === 0xd || rateCode === 0xe) i += 2;
  if (i >= b.length) return null;
  let crc = 0;
  for (let k = at; k < i; k++) { crc ^= b[k]!; for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff; }
  return crc === b[i] ? { number, blockSize, variable } : null;
}

const MP3_BITRATES = { v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
type Mp3Frame = { length: number; samples: number; sampleRate: number; mono: boolean; v1: boolean };
function mp3Frame(b: Buffer, at: number, end: number): Mp3Frame | null {
  if (at + 4 > end) return null;
  const h = b.readUInt32BE(at);
  const version = (h >>> 19) & 3, layer = (h >>> 17) & 3, bitrateIndex = (h >>> 12) & 15, rateIndex = (h >>> 10) & 3;
  if (h >>> 21 !== 0x7ff || version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null; // Layer III only
  const v1 = version === 3, sampleRate = MP3_RATES[version]![rateIndex]!, samples = v1 ? 1152 : 576;
  const bitrate = (v1 ? MP3_BITRATES.v1 : MP3_BITRATES.v2)[bitrateIndex]! * 1000;
  return { length: Math.floor((samples / 8) * bitrate / sampleRate) + ((h >>> 9) & 1), samples, sampleRate, mono: ((h >>> 6) & 3) === 3, v1 };
}
function mp3(b: Buffer): Inspection<AudioInfo> {
  let start = 0;
  if (ascii(b, 0, 3) === 'ID3') {
    if (b.length < 10 || [6, 7, 8, 9].some(i => b[i]! & 0x80)) return fail('The MP3 tag is invalid.');
    start = 10 + ((b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!) + (b[5]! & 0x10 ? 10 : 0);
  }
  let end = b.length;
  if (end - start >= 128 && ascii(b, end - 128, end - 125) === 'TAG') end -= 128; // ID3v1 at the end
  // The first frame is the first header within 64 KiB whose successor is also a valid header.
  let first = -1;
  for (let at = start; at < Math.min(end - 4, start + 65_536); at++) {
    if (b[at] !== 0xff) continue;
    const frame = mp3Frame(b, at, end);
    if (frame && mp3Frame(b, at + frame.length, end)) { first = at; break; }
  }
  if (first < 0) return fail('No MP3 audio frames were found.');
  let at = first, frames = 0, samples = 0;
  const head = mp3Frame(b, first, end)!;
  while (true) {
    const frame = mp3Frame(b, at, end);
    if (!frame || at + frame.length > end) break;
    if (frame.sampleRate !== head.sampleRate) return fail('The MP3 sample rate changes mid-file.');
    frames += 1; samples += frame.samples; at += frame.length;
  }
  // A Xing/Info/VBRI header frame carries no audio.
  const side = head.v1 ? (head.mono ? 17 : 32) : (head.mono ? 9 : 17);
  if (['Xing', 'Info'].includes(ascii(b, first + 4 + side, first + 8 + side)) || ascii(b, first + 36, first + 40) === 'VBRI') { frames -= 1; samples -= head.samples; }
  if (frames < 10 || (at - first) / (end - first) < 0.95) return fail('The MP3 file is damaged or not a complete MP3.');
  return { ok: true, info: { format: 'mp3', durationMs: Math.round((samples / head.sampleRate) * 1000), sampleRate: head.sampleRate, channels: head.mono ? 1 : 2 } };
}

export function inspectAudio(b: Buffer): Inspection<AudioInfo> {
  if (b.length > AUDIO_LIMITS.maxBytes) return fail('Audio files can be up to 60 MB.');
  if (b.length < 64) return fail('This file is too small to be a track.');
  let result: Inspection<AudioInfo>;
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') result = wav(b);
  else if (ascii(b, 0, 4) === 'fLaC') result = flac(b);
  else if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) result = mp3(b);
  else return fail('Upload a WAV, MP3 or FLAC file.');
  if (!result.ok) return result;
  if (result.info.durationMs < AUDIO_LIMITS.minMs) return fail('Tracks must be at least 5 seconds long.');
  if (result.info.durationMs > AUDIO_LIMITS.maxMs) return fail('Tracks can be up to 20 minutes long.');
  return result;
}

// ---------- Images ----------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_PRIVATE = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
function png(b: Buffer): Inspection<ImageInfo> {
  const kept: Buffer[] = [PNG_SIGNATURE];
  let at = 8, width = 0, height = 0, ended = false;
  while (at + 12 <= b.length) {
    const length = b.readUInt32BE(at), type = ascii(b, at + 4, at + 8), next = at + 12 + length;
    if (!/^[A-Za-z]{4}$/.test(type) || next > b.length) return fail('The PNG file is damaged.');
    if (at === 8) {
      if (type !== 'IHDR' || length !== 13) return fail('The PNG file is damaged.');
      width = b.readUInt32BE(at + 8); height = b.readUInt32BE(at + 12);
    }
    if (type === 'acTL') return fail('Animated images are not supported as covers.');
    if (!PNG_PRIVATE.has(type)) kept.push(b.subarray(at, next));
    at = next;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!width || !ended) return fail('The PNG file is incomplete.');
  return { ok: true, info: { format: 'png', width, height, data: Buffer.concat(kept) } };
}

function jpeg(b: Buffer): Inspection<ImageInfo> {
  const kept: Buffer[] = [b.subarray(0, 2)];
  let at = 2, width = 0, height = 0;
  while (true) {
    if (at + 4 > b.length || b[at] !== 0xff) return fail('The JPEG file is damaged.');
    while (b[at + 1] === 0xff && at + 2 < b.length) at += 1; // fill bytes
    const marker = b[at + 1]!;
    if (marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return fail('The JPEG file has no image data.');
    const length = b.readUInt16BE(at + 2), next = at + 2 + length;
    if (length < 2 || next > b.length) return fail('The JPEG file is damaged.');
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 7) return fail('The JPEG file is damaged.');
      height = b.readUInt16BE(at + 5); width = b.readUInt16BE(at + 7);
    }
    if (marker === 0xda) { kept.push(b.subarray(at)); break; } // start of scan: image data follows
    // Drop comments and application segments (EXIF/GPS, XMP, IPTC), keeping JFIF (E0), an ICC profile (E2) and Adobe colour info (EE).
    const icc = marker === 0xe2 && ascii(b, at + 4, at + 15) === 'ICC_PROFILE';
    const drop = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xee && !icc);
    if (!drop) kept.push(b.subarray(at, next));
    at = next;
  }
  if (!width || !height) return fail('The JPEG file has no image size.');
  if (b.lastIndexOf(Buffer.from([0xff, 0xd9])) < at) return fail('The JPEG file is incomplete.');
  return { ok: true, info: { format: 'jpeg', width, height, data: Buffer.concat(kept) } };
}

function webp(b: Buffer): Inspection<ImageInfo> {
  const riffEnd = 8 + b.readUInt32LE(4);
  if (riffEnd > b.length) return fail('The WebP file is incomplete.');
  const chunks: { id: string; data: Buffer }[] = [];
  for (let at = 12; at + 8 <= riffEnd;) {
    const id = ascii(b, at, at + 4), size = b.readUInt32LE(at + 4), body = at + 8;
    if (body + size > riffEnd) return fail('The WebP file is damaged.');
    chunks.push({ id, data: b.subarray(body, body + size) });
    at = body + size + (size & 1);
  }
  const image = chunks.find(chunk => chunk.id === 'VP8 ' || chunk.id === 'VP8L');
  const extended = chunks[0]?.id === 'VP8X' ? chunks[0].data : null;
  if (!image) return fail('The WebP file has no image data.');
  let width = 0, height = 0;
  if (extended) {
    if (extended.length < 10) return fail('The WebP file is damaged.');
    if (extended[0]! & 0x02) return fail('Animated images are not supported as covers.');
    width = 1 + extended.readUIntLE(4, 3); height = 1 + extended.readUIntLE(7, 3);
  } else if (image.id === 'VP8 ') {
    if (image.data.length < 10 || image.data[3] !== 0x9d || image.data[4] !== 0x01 || image.data[5] !== 0x2a) return fail('The WebP file is damaged.');
    width = image.data.readUInt16LE(6) & 0x3fff; height = image.data.readUInt16LE(8) & 0x3fff;
  } else {
    if (image.data.length < 5 || image.data[0] !== 0x2f) return fail('The WebP file is damaged.');
    const bits = image.data.readUInt32LE(1);
    width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1;
  }
  // Rebuild without EXIF and XMP chunks, clearing their flags in VP8X.
  const parts: Buffer[] = [];
  for (const chunk of chunks) {
    if (chunk.id === 'EXIF' || chunk.id === 'XMP ') continue;
    const data = chunk.id === 'VP8X' ? Buffer.from(chunk.data) : chunk.data;
    if (chunk.id === 'VP8X') data[0] = data[0]! & ~0x0c;
    const header = Buffer.alloc(8); header.write(chunk.id, 0, 'latin1'); header.writeUInt32LE(data.length, 4);
    parts.push(header, data, ...(data.length & 1 ? [Buffer.alloc(1)] : []));
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return { ok: true, info: { format: 'webp', width, height, data: Buffer.concat([head, body]) } };
}

/** Validates a cover image and returns a copy without embedded metadata. */
export function inspectImage(b: Buffer): Inspection<ImageInfo> {
  if (b.length > IMAGE_LIMITS.maxBytes) return fail('Cover images can be up to 5 MB.');
  if (b.length < 32) return fail('This file is too small to be an image.');
  let result: Inspection<ImageInfo>;
  if (b.subarray(0, 8).equals(PNG_SIGNATURE)) result = png(b);
  else if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) result = jpeg(b);
  else if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') result = webp(b);
  else return fail('Upload a PNG, JPEG or WebP cover.');
  if (!result.ok) return result;
  const { width, height } = result.info;
  if (Math.min(width, height) < IMAGE_LIMITS.minSide) return fail('Covers must be at least 200 × 200 pixels.');
  if (Math.max(width, height) > IMAGE_LIMITS.maxSide) return fail('Covers can be up to 6000 pixels on a side.');
  return result;
}
