export type RGB = readonly [number, number, number];

export function parseHex(hex: string): RGB {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new Error(`Invalid color "${hex}"`);
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function toHex([r, g, b]: RGB): string {
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function pack([r, g, b]: RGB): number {
  return (r << 16) | (g << 8) | b;
}

export function unpack(value: number): RGB {
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function fromLinear(linear: number): number {
  const l = Math.min(1, Math.max(0, linear));
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/** WCAG relative luminance, 0 (black) … 1 (white). */
export function luminance(rgb: RGB): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function contrastRatio(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function mix(from: RGB, to: RGB, amount: number): RGB {
  return [
    Math.round(from[0] + (to[0] - from[0]) * amount),
    Math.round(from[1] + (to[1] - from[1]) * amount),
    Math.round(from[2] + (to[2] - from[2]) * amount),
  ];
}

export interface ContrastResult {
  color: RGB;
  adjusted: boolean;
  /** False when even pure black/white cannot reach the ratio. */
  reachable: boolean;
}

/** Darkens `color` (keeping its hue) until it has at least `ratio` contrast against the lighter `background`. */
export function darkenToContrast(color: RGB, background: RGB, ratio: number): ContrastResult {
  const target = (luminance(background) + 0.05) / ratio - 0.05;
  if (target < 0) return { color: [0, 0, 0], adjusted: true, reachable: false };
  const current = luminance(color);
  if (current <= target) return { color, adjusted: false, reachable: true };
  // Scaling linear RGB scales luminance by the same factor; the small margin absorbs 8-bit rounding.
  const factor = (target / current) * 0.99;
  const scaled: RGB = [
    fromLinear(toLinear(color[0]) * factor),
    fromLinear(toLinear(color[1]) * factor),
    fromLinear(toLinear(color[2]) * factor),
  ];
  return { color: scaled, adjusted: true, reachable: true };
}

/** Lightens `color` toward white until it has at least `ratio` contrast against the darker `foreground`. */
export function lightenToContrast(color: RGB, foreground: RGB, ratio: number): ContrastResult {
  const target = ratio * (luminance(foreground) + 0.05) - 0.05;
  if (target > 1) return { color: [255, 255, 255], adjusted: true, reachable: false };
  const current = luminance(color);
  if (current >= target) return { color, adjusted: false, reachable: true };
  const amount = Math.min(1, ((target - current) / (1 - current)) * 1.01);
  const lightened: RGB = [
    fromLinear(toLinear(color[0]) + amount * (1 - toLinear(color[0]))),
    fromLinear(toLinear(color[1]) + amount * (1 - toLinear(color[1]))),
    fromLinear(toLinear(color[2]) + amount * (1 - toLinear(color[2]))),
  ];
  return { color: lightened, adjusted: true, reachable: true };
}
