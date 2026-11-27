// Utilidades PCM compartidas por el micrófono y el audio del celular.
export const RATE = 48000;
export const CHANNELS = 1;

// Resampleador lineal simple: Float32 mono -> RATE.
export function resample(input, inRate) {
  if (inRate === RATE || input.length < 2) return input;
  const ratio = inRate / RATE;
  const out = new Float32Array(Math.max(1, Math.round(input.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

export function toInt16(float32) {
  const buf = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    let s = float32[i] * 32767;
    s = Math.max(-32768, Math.min(32767, s));
    buf[i] = s | 0;
  }
  return new Uint8Array(buf.buffer);
}

// RMS (0..1) de un buffer PCM16 LE, para el medidor.
export function pcm16Rms(bytes) {
  let sum = 0;
  for (let i = 1; i < bytes.length; i += 2) {
    const s = (bytes[i] << 8) | bytes[i - 1];
    sum += s * s;
  }
  return Math.sqrt(sum / Math.max(1, bytes.length / 2)) / 32768;
}
