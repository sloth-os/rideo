/** WAV files of renders (docs/design/sound-design.md#in-the-cut): 16-bit PCM, stereo, little-endian. */

/** Two channels as a 16-bit PCM WAV file. */
export function encodeWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const frames = Math.min(left.length, right.length);
  const data = frames * 4;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, data, true);
  const q = (x: number) => {
    const c = x < -1 ? -1 : x > 1 ? 1 : x;
    return Math.round(c < 0 ? c * 32768 : c * 32767);
  };
  let at = 44;
  for (let i = 0; i < frames; i++) {
    v.setInt16(at, q(left[i]!), true);
    v.setInt16(at + 2, q(right[i]!), true);
    at += 4;
  }
  return new Uint8Array(buf);
}

/** A PCM WAV file (16-bit or 32-bit float, mono or stereo) as float channels. */
export function decodeWav(bytes: Uint8Array): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
} {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let at = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (at + 8 <= bytes.length) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ')
      fmt = {
        format: v.getUint16(body, true),
        channels: v.getUint16(body + 2, true),
        rate: v.getUint32(body + 4, true),
        bits: v.getUint16(body + 14, true),
      };
    if (id === 'data' && fmt) {
      const bytesPer = fmt.bits / 8;
      const frames = Math.floor(Math.min(size, bytes.length - body) / (bytesPer * fmt.channels));
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++)
        for (let ch = 0; ch < Math.min(2, fmt.channels); ch++) {
          const o = body + (i * fmt.channels + ch) * bytesPer;
          const x =
            fmt.format === 3 && fmt.bits === 32
              ? v.getFloat32(o, true)
              : fmt.bits === 16
                ? v.getInt16(o, true) / 32768
                : 0;
          (ch === 0 ? left : right)[i] = x;
        }
      if (fmt.channels === 1) right.set(left);
      return { left, right, sampleRate: fmt.rate };
    }
    at = body + size + (size % 2);
  }
  throw new Error('a WAV file without PCM data');
}
