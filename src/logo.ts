import { cssFont } from './font.ts';

export type LogoKind = 'circle' | 'ring' | 'heart' | 'star' | 'text' | 'image';
type ShapeKind = Exclude<LogoKind, 'text' | 'image'>;

export interface LogoImage {
  element: HTMLImageElement;
  width: number;
  height: number;
  name: string;
  id: number;
}

export interface LogoSettings {
  kind: LogoKind;
  text: string;
  image: LogoImage | null;
  color: string;
  /** Replace the logo's own colors (image, emoji) with `color`. */
  recolor: boolean;
  /** Treat near-white image pixels as background, e.g. for JPGs without transparency. */
  ignoreWhite: boolean;
  /** Logo box edge as a fraction of the QR symbol width. */
  scale: number;
  /** Offset of the logo center as a fraction of the QR symbol width. */
  offsetX: number;
  offsetY: number;
  /** Share of a module the logo must cover before the module takes its color. */
  threshold: number;
}

export interface LogoSample {
  /** Row-major, 1 = module lies inside the logo. */
  covered: Uint8Array;
  /** Row-major 0xRRGGBB dominant logo color per covered module. */
  colors: Uint32Array;
}

function starPath(points: number, outer: number, inner: number): string {
  // Vertically centers the star's bounding box: its lowest points sit at outer·cos(π/points) below the center.
  const cy = (1 + outer - outer * Math.cos(Math.PI / points)) / 2;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    d += `${i === 0 ? 'M' : 'L'}${(0.5 + r * Math.cos(angle)).toFixed(4)} ${(cy + r * Math.sin(angle)).toFixed(4)}`;
  }
  return `${d}Z`;
}

/** Shape outlines in a unit square. */
export const SHAPES: Record<ShapeKind, { d: string; evenOdd: boolean }> = {
  circle: { d: 'M0 .5a.5 .5 0 1 0 1 0a.5 .5 0 1 0-1 0Z', evenOdd: false },
  ring: {
    d: 'M0 .5a.5 .5 0 1 0 1 0a.5 .5 0 1 0-1 0ZM.18 .5a.32 .32 0 1 0 .64 0a.32 .32 0 1 0-.64 0Z',
    evenOdd: true,
  },
  heart: {
    d:
      'M.5 .95C.2 .72 0 .52 0 .3C0 .13 .13 .02 .28 .02C.38 .02 .46 .08 .5 .17' +
      'C.54 .08 .62 .02 .72 .02C.87 .02 1 .13 1 .3C1 .52 .8 .72 .5 .95Z',
    evenOdd: false,
  },
  star: { d: starPath(5, 0.5, 0.24), evenOdd: false },
};

const shapeCache = new Map<ShapeKind, Path2D>();
function shapePath(kind: ShapeKind): Path2D {
  let path = shapeCache.get(kind);
  if (!path) {
    path = new Path2D(SHAPES[kind].d);
    shapeCache.set(kind, path);
  }
  return path;
}

export function hasContent(logo: LogoSettings): boolean {
  if (logo.kind === 'image') return logo.image !== null;
  if (logo.kind === 'text') return logo.text.trim().length > 0;
  return true;
}

/** The square box the logo is fitted into, for a QR symbol `side` pixels wide. */
export function logoBox(logo: LogoSettings, side: number): { x: number; y: number; size: number } {
  const size = logo.scale * side;
  return {
    x: side / 2 + logo.offsetX * side - size / 2,
    y: side / 2 + logo.offsetY * side - size / 2,
    size,
  };
}

function drawFittedText(ctx: CanvasRenderingContext2D, text: string, color: string, x: number, y: number, size: number) {
  const font = (px: number) => cssFont(800, px);
  ctx.font = font(100);
  const probe = ctx.measureText(text);
  const probeW = probe.actualBoundingBoxLeft + probe.actualBoundingBoxRight;
  const probeH = probe.actualBoundingBoxAscent + probe.actualBoundingBoxDescent;
  if (probeW <= 0 || probeH <= 0) return;
  ctx.font = font((100 * size) / Math.max(probeW, probeH));
  const m = ctx.measureText(text);
  const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x + (size - w) / 2 + m.actualBoundingBoxLeft, y + (size - h) / 2 + m.actualBoundingBoxAscent);
}

export function drawLogo(ctx: CanvasRenderingContext2D, logo: LogoSettings, x: number, y: number, size: number): void {
  ctx.save();
  switch (logo.kind) {
    case 'image': {
      if (!logo.image) break;
      const { element, width, height } = logo.image;
      const k = size / Math.max(width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(element, x + (size - width * k) / 2, y + (size - height * k) / 2, width * k, height * k);
      break;
    }
    case 'text': {
      const text = logo.text.trim();
      if (text) drawFittedText(ctx, text, logo.color, x, y, size);
      break;
    }
    default: {
      ctx.translate(x, y);
      ctx.scale(size, size);
      ctx.fillStyle = logo.color;
      ctx.fill(shapePath(logo.kind), SHAPES[logo.kind].evenOdd ? 'evenodd' : 'nonzero');
    }
  }
  ctx.restore();
}

let scratch: CanvasRenderingContext2D | null = null;

function scratchContext(side: number): CanvasRenderingContext2D {
  if (!scratch) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
    scratch = ctx;
  }
  if (scratch.canvas.width !== side) {
    scratch.canvas.width = side;
    scratch.canvas.height = side;
  }
  return scratch;
}

/**
 * Rasterizes the logo over a `modules`×`modules` grid and decides, per module, whether the logo
 * covers it and which color it has there.
 */
export function sampleLogo(logo: LogoSettings, modules: number): LogoSample {
  // Fewer samples per module on dense symbols keeps the raster near 1200 px wide.
  const samples = Math.max(4, Math.min(8, Math.floor(1200 / modules)));
  const side = modules * samples;
  const ctx = scratchContext(side);
  ctx.clearRect(0, 0, side, side);
  const box = logoBox(logo, side);
  drawLogo(ctx, logo, box.x, box.y, box.size);
  const { data } = ctx.getImageData(0, 0, side, side);

  const covered = new Uint8Array(modules * modules);
  const colors = new Uint32Array(modules * modules);
  const needed = Math.max(1, Math.ceil(logo.threshold * samples * samples));
  const ignoreWhite = logo.kind === 'image' && logo.ignoreWhite;
  // Per module: count and RGB sums per coarse color bucket. The dominant bucket wins so that a module
  // straddling two logo colors takes one of them instead of a muddy average.
  const buckets = new Map<number, [number, number, number, number]>();

  for (let my = 0; my < modules; my++) {
    for (let mx = 0; mx < modules; mx++) {
      buckets.clear();
      let inside = 0;
      for (let sy = 0; sy < samples; sy++) {
        let p = ((my * samples + sy) * side + mx * samples) * 4;
        for (let sx = 0; sx < samples; sx++, p += 4) {
          if (data[p + 3] < 128) continue;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          if (ignoreWhite && r >= 235 && g >= 235 && b >= 235) continue;
          inside++;
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          const acc = buckets.get(key);
          if (acc) {
            acc[0]++;
            acc[1] += r;
            acc[2] += g;
            acc[3] += b;
          } else {
            buckets.set(key, [1, r, g, b]);
          }
        }
      }
      if (inside < needed) continue;
      let best: [number, number, number, number] | null = null;
      for (const acc of buckets.values()) if (!best || acc[0] > best[0]) best = acc;
      if (!best) continue;
      const i = my * modules + mx;
      covered[i] = 1;
      colors[i] =
        (Math.round(best[1] / best[0]) << 16) | (Math.round(best[2] / best[0]) << 8) | Math.round(best[3] / best[0]);
    }
  }
  return { covered, colors };
}

let nextImageId = 1;

async function svgIntrinsicSize(file: File): Promise<{ width: number; height: number } | null> {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const viewBox = doc.documentElement.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (viewBox && viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: viewBox[2], height: viewBox[3] };
  }
  return null;
}

export async function loadLogoImage(file: File): Promise<LogoImage> {
  if (!file.type.startsWith('image/')) throw new Error(`"${file.name}" is not an image.`);
  const url = URL.createObjectURL(file);
  const element = new Image();
  element.src = url;
  try {
    await element.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(`"${file.name}" could not be decoded as an image.`);
  }
  let width = element.naturalWidth;
  let height = element.naturalHeight;
  if (!width || !height) {
    // SVGs without width/height have no intrinsic size; their viewBox still gives the aspect ratio.
    const size = file.type === 'image/svg+xml' ? await svgIntrinsicSize(file) : null;
    if (!size) {
      URL.revokeObjectURL(url);
      throw new Error(`"${file.name}" has no size. Add width/height or a viewBox to the SVG.`);
    }
    ({ width, height } = size);
  }
  return { element, width, height, name: file.name, id: nextImageId++ };
}

export function releaseLogoImage(image: LogoImage): void {
  URL.revokeObjectURL(image.element.src);
}
