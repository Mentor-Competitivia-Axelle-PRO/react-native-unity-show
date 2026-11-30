// Lift quiet mono PCM16 speech before Unity plays it. The soft knee keeps
// louder syllables below full scale instead of clipping them flat.
export function boostWavSpeech(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const label = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  let dataOffset = -1;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset + 4, true);
    if (label(offset) === 'data') {
      dataOffset = offset + 8;
      dataLength = Math.min(size, bytes.length - dataOffset) & ~1;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset < 0 || dataLength < 2) return;

  const samples = dataLength / 2;
  let squareSum = 0;
  for (let index = 0; index < samples; index++) {
    const value = view.getInt16(dataOffset + index * 2, true) / 32768;
    squareSum += value * value;
  }
  const rms = Math.sqrt(squareSum / samples);
  if (rms === 0) return;
  const gain = Math.min(2.5, 0.14 / rms);
  if (gain <= 1.05) return;

  for (let index = 0; index < samples; index++) {
    const value = view.getInt16(dataOffset + index * 2, true) / 32768;
    const raised = value * gain;
    const magnitude = Math.abs(raised);
    const limited = magnitude <= 0.8
      ? magnitude
      : 0.8 + 0.2 * (1 - Math.exp(-(magnitude - 0.8) / 0.2));
    const output = Math.sign(raised) * Math.min(limited, 0.9999);
    view.setInt16(dataOffset + index * 2, Math.round(output * 32767), true);
  }
}
