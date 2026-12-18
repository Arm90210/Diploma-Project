import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectAudio, inspectImage } from '../src/modules/media/inspect.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/media/${name}`, import.meta.url));

/** A PCM WAV built from its parts, so each header field can be made wrong on purpose. */
export function wavFile({ seconds = 6, rate = 8000, channels = 1, bits = 16, tag = 1, byteRate, extraChunk = false, dataBytes }: { seconds?: number; rate?: number; channels?: number; bits?: number; tag?: number; byteRate?: number; extraChunk?: boolean; dataBytes?: number } = {}) {
  const block = channels * bits / 8;
  const data = Buffer.alloc(dataBytes ?? Math.round(seconds * rate) * block);
  for (let i = 0; i + 1 < data.length; i += 2) data.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), i);
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'latin1'); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(tag, 8); fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(rate, 12); fmt.writeUInt32LE(byteRate ?? rate * block, 16); fmt.writeUInt16LE(block, 20); fmt.writeUInt16LE(bits, 22);
  const list = extraChunk ? Buffer.concat([Buffer.from('LIST'), Buffer.from([5, 0, 0, 0]), Buffer.from('INFOx'), Buffer.alloc(1)]) : Buffer.alloc(0);
  const head = Buffer.alloc(8); head.write('data', 0, 'latin1'); head.writeUInt32LE(data.length, 4);
  const body = Buffer.concat([Buffer.from('WAVE'), fmt, list, head, data]);
  const riff = Buffer.alloc(8); riff.write('RIFF', 0, 'latin1'); riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}
const refused = (result: { ok: boolean; reason?: string }, pattern: RegExp) => { assert.equal(result.ok, false); assert.match(result.reason!, pattern); };

test('WAV: duration from the chunk sizes; odd-sized chunks skipped; wrong or truncated headers refused', () => {
  assert.deepEqual(inspectAudio(wavFile()), { ok: true, info: { format: 'wav', durationMs: 6000, sampleRate: 8000, channels: 1 } });
  assert.deepEqual(inspectAudio(wavFile({ seconds: 7.5, rate: 44100, channels: 2, extraChunk: true })), { ok: true, info: { format: 'wav', durationMs: 7500, sampleRate: 44100, channels: 2 } });
  refused(inspectAudio(wavFile({ byteRate: 1234 })), /inconsistent/);
  refused(inspectAudio(wavFile({ tag: 2 })), /PCM/);           // ADPCM and other codecs
  refused(inspectAudio(wavFile({ bits: 12 })), /PCM/);
  refused(inspectAudio(wavFile({ rate: 4000 })), /inconsistent/);
  refused(inspectAudio(wavFile({ seconds: 3 })), /at least 5 seconds/);
  refused(inspectAudio(wavFile({ seconds: 1201 })), /up to 20 minutes/);
  refused(inspectAudio(wavFile().subarray(0, 20_000)), /incomplete/);
  refused(inspectAudio(wavFile({ dataBytes: 0 })), /too small/);
  const noData = Buffer.concat([wavFile().subarray(0, 36), Buffer.alloc(100)]); noData.writeUInt32LE(noData.length - 8, 4);
  refused(inspectAudio(noData), /no audio data/); // a format block, then no data chunk
});

test('MP3 and FLAC from real encoders pass with their decoded length; cut or corrupted ones do not', () => {
  const mp3 = fixture('tone.mp3'), flac = fixture('tone.flac');
  assert.deepEqual(inspectAudio(mp3), { ok: true, info: { format: 'mp3', durationMs: 6084, sampleRate: 16000, channels: 1 } });
  assert.deepEqual(inspectAudio(flac), { ok: true, info: { format: 'flac', durationMs: 6000, sampleRate: 8000, channels: 1 } });
  // A cut MP3 is still MP3, but its length is what is really there (or too short to keep).
  refused(inspectAudio(mp3.subarray(0, Math.floor(mp3.length * 0.7))), /at least 5 seconds/);
  // FLAC states its length up front; a cut file ends before it.
  refused(inspectAudio(flac.subarray(0, Math.floor(flac.length * 0.8))), /incomplete/);
  // Damage in the middle of an MP3 breaks the frame chain.
  const broken = Buffer.from(mp3); broken.fill(0x00, Math.floor(mp3.length / 3), Math.floor(mp3.length / 3) + 2000);
  refused(inspectAudio(broken), /damaged/);
  // Only the magic bytes right is not enough.
  refused(inspectAudio(Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(200, 0x11)])), /FLAC/);
  refused(inspectAudio(Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.alloc(5000, 0x41)])), /No MP3 audio frames/);
});

test('other files are refused whatever their name or claimed type', () => {
  refused(inspectAudio(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.padEnd(200))), /WAV, MP3 or FLAC/);
  refused(inspectAudio(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(500)])), /WAV, MP3 or FLAC/);
  refused(inspectAudio(fixture('cover.png')), /WAV, MP3 or FLAC/);
  refused(inspectAudio(Buffer.alloc(32)), /too small/);
  refused(inspectAudio(Buffer.alloc(61 * 1024 * 1024)), /60 MB/);
  refused(inspectImage(fixture('tone.mp3')), /PNG, JPEG or WebP/);
  refused(inspectImage(Buffer.from('GIF89a'.padEnd(100))), /PNG, JPEG or WebP/);
  refused(inspectImage(Buffer.from('<svg onload="alert(1)"></svg>'.padEnd(100))), /PNG, JPEG or WebP/);
});

// Inserts a PNG chunk before IEND (CRC left zero: chunks are not CRC-checked, only removed or kept).
const pngWith = (png: Buffer, type: string, data: Buffer) => {
  const chunk = Buffer.alloc(12 + data.length); chunk.writeUInt32BE(data.length, 0); chunk.write(type, 4, 'latin1'); data.copy(chunk, 8);
  return Buffer.concat([png.subarray(0, png.length - 12), chunk, png.subarray(png.length - 12)]);
};
test('covers: size from the header; text, EXIF and time chunks or segments are removed', () => {
  const png = fixture('cover.png'), jpg = fixture('cover.jpg'), webp = fixture('cover.webp');
  for (const [file, format] of [[png, 'png'], [jpg, 'jpeg'], [webp, 'webp']] as const) {
    const result = inspectImage(file);
    assert.ok(result.ok);
    assert.deepEqual([result.info.format, result.info.width, result.info.height], [format, 240, 240]);
  }
  // PNG: a GPS note in a text chunk and an eXIf chunk disappear; the image data stays byte-for-byte.
  const tagged = pngWith(pngWith(png, 'tEXt', Buffer.from('Comment\0GPS 40.18N 44.51E')), 'eXIf', Buffer.from('MM\0*private'));
  const cleanPng = inspectImage(tagged);
  assert.ok(cleanPng.ok && !cleanPng.info.data.includes('GPS') && !cleanPng.info.data.includes('private'));
  assert.ok(cleanPng.ok && cleanPng.info.data.equals(inspectImage(png).ok ? (inspectImage(png) as { info: { data: Buffer } }).info.data : Buffer.alloc(0)));
  refused(inspectImage(pngWith(png, 'acTL', Buffer.alloc(8))), /Animated/);
  refused(inspectImage(png.subarray(0, png.length - 12)), /incomplete/);
  // JPEG: an EXIF (APP1) segment with GPS and a comment are removed; the scan data is kept.
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x15]), Buffer.from('Exif\0\0GPS-40.18N-44')]);
  const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x0a]), Buffer.from('Phone 15')]);
  const withMeta = Buffer.concat([jpg.subarray(0, 2), exif, comment, jpg.subarray(2)]);
  const cleanJpg = inspectImage(withMeta);
  assert.ok(cleanJpg.ok && !cleanJpg.info.data.includes('GPS') && !cleanJpg.info.data.includes('Phone'));
  assert.ok(cleanJpg.ok && cleanJpg.info.data.subarray(-100).equals(jpg.subarray(-100)));
  refused(inspectImage(jpg.subarray(0, 600)), /damaged|incomplete/);
  // WebP: wrapped as extended (VP8X) with EXIF and XMP chunks; those go and their flags are cleared.
  const chunk = (id: string, data: Buffer) => { const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x0c; vp8x.writeUIntLE(239, 4, 3); vp8x.writeUIntLE(239, 7, 3);
  const inner = Buffer.concat([chunk('VP8X', vp8x), webp.subarray(12), chunk('EXIF', Buffer.from('GPS 40N')), chunk('XMP ', Buffer.from('<x:xmpmeta/>'))]);
  const riff = Buffer.alloc(12); riff.write('RIFF', 0, 'latin1'); riff.writeUInt32LE(inner.length + 4, 4); riff.write('WEBP', 8, 'latin1');
  const cleanWebp = inspectImage(Buffer.concat([riff, inner]));
  assert.ok(cleanWebp.ok);
  assert.deepEqual([cleanWebp.info.width, cleanWebp.info.height], [240, 240]);
  assert.ok(!cleanWebp.info.data.includes('GPS') && !cleanWebp.info.data.includes('xmpmeta'));
  assert.equal(cleanWebp.info.data[20]! & 0x0c, 0, 'EXIF and XMP flags cleared');
  assert.equal(cleanWebp.info.data.readUInt32LE(4), cleanWebp.info.data.length - 8, 'RIFF size rewritten');
  vp8x[0] = 0x02; // animation flag
  const animated = Buffer.concat([chunk('VP8X', vp8x), webp.subarray(12)]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(animated.length + 4, 4); head.write('WEBP', 8, 'latin1');
  refused(inspectImage(Buffer.concat([head, animated])), /Animated/);
});

test('cover limits: 200 px minimum, 6000 px maximum, 5 MB', () => {
  const png = Buffer.from(fixture('cover.png'));
  const resized = (width: number, height: number) => { const copy = Buffer.from(png); copy.writeUInt32BE(width, 16); copy.writeUInt32BE(height, 20); return copy; };
  refused(inspectImage(resized(199, 400)), /at least 200/);
  refused(inspectImage(resized(6001, 400)), /6000 pixels/);
  assert.ok(inspectImage(resized(200, 6000)).ok);
  refused(inspectImage(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)])), /5 MB/);
});
