import { create } from 'qrcode';

export type ErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export const MAX_VERSION = 40;

export interface QrMatrix {
  size: number;
  version: number;
  /** Smallest version that holds the data at this error correction level. */
  minimalVersion: number;
  /** Row-major, 1 = dark module. */
  dark: Uint8Array;
  /** Row-major, 1 = function pattern module (finder, timing, alignment, format/version info). */
  reserved: Uint8Array;
}

/** Builds the symbol at `minVersion` or, if the data needs more room, at the smallest version that fits. */
export function createMatrix(text: string, errorCorrection: ErrorCorrection, minVersion = 1): QrMatrix {
  const smallest = create(text, { errorCorrectionLevel: errorCorrection });
  const qr =
    minVersion > smallest.version
      ? create(text, { errorCorrectionLevel: errorCorrection, version: Math.min(minVersion, MAX_VERSION) })
      : smallest;
  return {
    size: qr.modules.size,
    version: qr.version,
    minimalVersion: smallest.version,
    dark: Uint8Array.from(qr.modules.data),
    reserved: Uint8Array.from(qr.modules.reservedBit),
  };
}

/** Top-left corners of the three 7×7 finder patterns. */
export function finderOrigins(size: number): [number, number][] {
  return [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];
}

/** True for a finder pattern cell or its one-module light separator. */
export function isFinderCell(size: number, x: number, y: number): boolean {
  const near = (v: number) => v < 8;
  const far = (v: number) => v >= size - 8;
  return (near(x) && near(y)) || (far(x) && near(y)) || (near(x) && far(y));
}
