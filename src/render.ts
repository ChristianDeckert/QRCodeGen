import {
  contrastRatio,
  darkenToContrast,
  lightenToContrast,
  luminance,
  mix,
  pack,
  parseHex,
  toHex,
  unpack,
} from './color.ts';
import { cssFont, FONT_STACK } from './font.ts';
import type { LogoSample } from './logo.ts';
import { finderOrigins, isFinderCell, type QrMatrix } from './qr.ts';

export type ModuleShape = 'square' | 'rounded' | 'dot';

/**
 * `dots`: dark modules under the logo take its color.
 * `fill`: the whole logo area takes its color and light modules keep only a light center dot. Scanners
 * sample module centers, so the data stays intact while the logo reads as a solid shape.
 */
export type LogoStyle = 'dots' | 'fill';

export interface StyleSettings {
  darkColor: string;
  lightColor: string;
  moduleShape: ModuleShape;
  /** Module edge as a fraction of its cell, outside the logo. */
  moduleSize: number;
  /** Module edge as a fraction of its cell, inside the logo (`dots` style). */
  logoModuleSize: number;
  /** 0…1 how strongly cells under the logo are tinted with the logo color (`dots` style). */
  lightTint: number;
  logoStyle: LogoStyle;
  /** Light center dot edge as a fraction of its cell, inside the logo (`fill` style). */
  lightDotSize: number;
  /** Draw finder patterns solid in the dark color instead of as logo-colored modules. */
  protectFinders: boolean;
  finderShape: ModuleShape;
  /** Quiet zone width in modules. */
  margin: number;
  /** Darken logo colors (and lighten tints) that fall below `minContrast`. */
  keepContrast: boolean;
  minContrast: number;
}

export interface SubtitleSettings {
  /** One line of text; empty for no subtitle. */
  text: string;
  /** Font size as a fraction of the image width. */
  size: number;
  color: string;
  weight: number;
}

/** Font metrics of `text` set in `font`, in that font's pixels. */
export type MeasureText = (text: string, font: string) => { width: number; ascent: number; descent: number };

export interface SceneInput {
  matrix: QrMatrix;
  sample: LogoSample | null;
  logoColor: string;
  /** Use each module's sampled logo color instead of `logoColor`. */
  useSampledColors: boolean;
  style: StyleSettings;
  subtitle: SubtitleSettings;
  measureText: MeasureText;
}

export interface SubtitleLayout {
  text: string;
  /** Horizontal center, in modules. */
  x: number;
  /** Baseline, in modules from the top. */
  baseline: number;
  /** In modules. */
  fontSize: number;
  color: string;
  weight: number;
}

export interface Fill {
  color: string;
  d: string;
  evenOdd: boolean;
}

export interface Scene {
  /** Image size in modules, quiet zone and subtitle included. */
  width: number;
  height: number;
  background: string;
  /** Painted in order over the background. */
  fills: Fill[];
  /** Modules drawn in a logo color. */
  logoModules: number;
  crispEdges: boolean;
  subtitle: SubtitleLayout | null;
  notes: string[];
  warnings: string[];
}

const num = (v: number) => +v.toFixed(3);

function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  if (r <= 0) return `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h${num(-w)}z`;
  const ix = num(w - 2 * r);
  const iy = num(h - 2 * r);
  const rr = num(r);
  return (
    `M${num(x + r)} ${num(y)}h${ix}a${rr} ${rr} 0 0 1 ${rr} ${rr}v${iy}` +
    `a${rr} ${rr} 0 0 1 ${-rr} ${rr}h${-ix}a${rr} ${rr} 0 0 1 ${-rr} ${-rr}v${-iy}a${rr} ${rr} 0 0 1 ${rr} ${-rr}z`
  );
}

function circle(cx: number, cy: number, r: number): string {
  const rr = num(r);
  return `M${num(cx - r)} ${num(cy)}a${rr} ${rr} 0 1 0 ${num(2 * r)} 0a${rr} ${rr} 0 1 0 ${num(-2 * r)} 0z`;
}

export function modulePath(shape: ModuleShape, x: number, y: number, size: number): string {
  const inset = (1 - size) / 2;
  switch (shape) {
    case 'square':
      return roundedRect(x + inset, y + inset, size, size, 0);
    case 'rounded':
      return roundedRect(x + inset, y + inset, size, size, size * 0.35);
    case 'dot':
      return circle(x + 0.5, y + 0.5, size / 2);
  }
}

/** Outer 7×7 ring, its 5×5 hole and the 3×3 eye; meant to be filled with the even-odd rule. */
export function finderPath(shape: ModuleShape, x: number, y: number): string {
  switch (shape) {
    case 'square':
      return roundedRect(x, y, 7, 7, 0) + roundedRect(x + 1, y + 1, 5, 5, 0) + roundedRect(x + 2, y + 2, 3, 3, 0);
    case 'rounded':
      return roundedRect(x, y, 7, 7, 2) + roundedRect(x + 1, y + 1, 5, 5, 1) + roundedRect(x + 2, y + 2, 3, 3, 0.75);
    case 'dot':
      return circle(x + 3.5, y + 3.5, 3.5) + circle(x + 3.5, y + 3.5, 2.5) + circle(x + 3.5, y + 3.5, 1.5);
  }
}

const MEASURE_PX = 100;

/**
 * Places the subtitle below the symbol, past the full quiet zone so scanners still see clear space on
 * every side, and shrinks it if it would be wider than the symbol plus half the margin on each side.
 */
function layoutSubtitle(
  settings: SubtitleSettings,
  measureText: MeasureText,
  symbolSize: number,
  margin: number,
  notes: string[],
): { layout: SubtitleLayout; height: number } | null {
  const text = settings.text.trim();
  if (!text) return null;
  const width = symbolSize + 2 * margin;
  const metrics = measureText(text, cssFont(settings.weight, MEASURE_PX));
  const maxWidth = symbolSize + margin;
  const requested = settings.size * width;
  const fitting = metrics.width > 0 ? (maxWidth * MEASURE_PX) / metrics.width : requested;
  if (fitting < requested) notes.push('The subtitle was made smaller so it fits the width of the code.');
  const fontSize = Math.min(requested, fitting);
  const em = fontSize / MEASURE_PX;
  const top = margin + symbolSize + Math.max(margin, 1.5);
  const baseline = top + metrics.ascent * em;
  return {
    layout: { text, x: width / 2, baseline, fontSize, color: settings.color, weight: settings.weight },
    height: baseline + metrics.descent * em + Math.max(margin, 1),
  };
}

export function buildScene({
  matrix,
  sample,
  logoColor,
  useSampledColors,
  style,
  subtitle,
  measureText,
}: SceneInput): Scene {
  const { size, dark } = matrix;
  const margin = style.margin;
  const background = parseHex(style.lightColor);
  const base = parseHex(style.darkColor);
  const baseHex = toHex(base);
  const notes: string[] = [];
  const warnings: string[] = [];

  const inverted = luminance(base) > luminance(background);
  const baseRatio = contrastRatio(base, background);
  if (inverted) {
    warnings.push('Modules are lighter than the background. Many scanners cannot read inverted codes.');
  } else if (baseRatio < style.minContrast) {
    warnings.push(`Module color has only ${baseRatio.toFixed(1)}:1 contrast against the background.`);
  }

  const enforce = style.keepContrast && !inverted;
  let darkened = false;
  let tintsLightened = false;
  let unreachable = false;
  let lowContrast = false;
  const resolved = new Map<number, { dark: string; tint: string }>();
  const resolve = (packed: number) => {
    const hit = resolved.get(packed);
    if (hit) return hit;
    const color = unpack(packed);
    let darkRgb = color;
    if (enforce) {
      const result = darkenToContrast(color, background, style.minContrast);
      darkened ||= result.adjusted;
      unreachable ||= !result.reachable;
      darkRgb = result.color;
    } else if (!inverted && contrastRatio(color, background) < style.minContrast) {
      lowContrast = true;
    }
    let tintRgb = mix(background, color, style.lightTint);
    if (enforce && style.lightTint > 0 && style.logoStyle === 'dots') {
      const result = lightenToContrast(tintRgb, darkRgb, style.minContrast);
      tintsLightened ||= result.adjusted;
      unreachable ||= !result.reachable;
      tintRgb = result.color;
    }
    const entry = { dark: toHex(darkRgb), tint: toHex(tintRgb) };
    resolved.set(packed, entry);
    return entry;
  };

  const tints = new Map<string, string[]>();
  const modules = new Map<string, string[]>();
  const holes: string[] = [];
  const add = (layer: Map<string, string[]>, color: string, d: string) => {
    const list = layer.get(color);
    if (list) list.push(d);
    else layer.set(color, [d]);
  };

  const fill = style.logoStyle === 'fill';
  const tint = !fill && style.lightTint > 0;
  const singleColor = pack(parseHex(logoColor));
  let logoModules = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (style.protectFinders && isFinderCell(size, x, y)) continue;
      const i = y * size + x;
      const cx = x + margin;
      const cy = y + margin;
      if (!sample || !sample.covered[i]) {
        if (dark[i]) add(modules, baseHex, modulePath(style.moduleShape, cx, cy, style.moduleSize));
        continue;
      }
      const colors = resolve(useSampledColors ? sample.colors[i] : singleColor);
      if (fill) {
        // Timing and alignment patterns stay plain so detectors find them where they expect them.
        if (matrix.reserved[i] && !dark[i]) continue;
        add(tints, colors.dark, roundedRect(cx, cy, 1, 1, 0));
        if (!dark[i]) holes.push(modulePath(style.moduleShape, cx, cy, style.lightDotSize));
        logoModules++;
        continue;
      }
      if (tint) add(tints, colors.tint, roundedRect(cx, cy, 1, 1, 0));
      if (dark[i]) {
        add(modules, colors.dark, modulePath(style.moduleShape, cx, cy, style.logoModuleSize));
        logoModules++;
      }
    }
  }

  const fills: Fill[] = [];
  for (const [color, paths] of tints) fills.push({ color, d: paths.join(''), evenOdd: false });
  for (const [color, paths] of modules) fills.push({ color, d: paths.join(''), evenOdd: false });
  if (holes.length) fills.push({ color: toHex(background), d: holes.join(''), evenOdd: false });
  if (style.protectFinders) {
    const d = finderOrigins(size)
      .map(([fx, fy]) => finderPath(style.finderShape, fx + margin, fy + margin))
      .join('');
    fills.push({ color: baseHex, d, evenOdd: true });
  }

  if (darkened) notes.push(`Light logo colors were darkened to keep ${style.minContrast.toFixed(1)}:1 contrast.`);
  if (tintsLightened) notes.push('Tints were lightened to stay distinguishable from the logo modules.');
  if (lowContrast) {
    warnings.push(
      `Some logo colors have less than ${style.minContrast.toFixed(1)}:1 contrast. Phone cameras may miss them in poor light.`,
    );
  }
  if (unreachable) warnings.push(`The background is too dark to reach ${style.minContrast.toFixed(1)}:1 contrast.`);

  const width = size + 2 * margin;
  const caption = layoutSubtitle(subtitle, measureText, size, margin, notes);
  return {
    width,
    height: caption ? caption.height : width,
    background: toHex(background),
    fills,
    logoModules,
    crispEdges: style.moduleShape === 'square' && (!style.protectFinders || style.finderShape === 'square'),
    subtitle: caption?.layout ?? null,
    notes,
    warnings,
  };
}

const pathCache = new WeakMap<Fill, Path2D>();

/** Paints the scene at the context's origin with `scale` pixels per module. */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, scale: number): void {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = scene.background;
  ctx.fillRect(0, 0, scene.width, scene.height);
  for (const fill of scene.fills) {
    let path = pathCache.get(fill);
    if (!path) {
      path = new Path2D(fill.d);
      pathCache.set(fill, path);
    }
    ctx.fillStyle = fill.color;
    ctx.fill(path, fill.evenOdd ? 'evenodd' : 'nonzero');
  }
  ctx.restore();

  const subtitle = scene.subtitle;
  if (subtitle) {
    // Set in device pixels rather than under the module scale, so glyphs are hinted at their real size.
    ctx.save();
    ctx.font = cssFont(subtitle.weight, subtitle.fontSize * scale);
    ctx.fillStyle = subtitle.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(subtitle.text, subtitle.x * scale, subtitle.baseline * scale);
    ctx.restore();
  }
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** `pixels` is the width; the height follows the scene's aspect ratio. */
export function sceneToSvg(scene: Scene, pixels: number): string {
  const { width: w, height: h, subtitle } = scene;
  const paths = scene.fills
    .map((f) => `<path fill="${f.color}"${f.evenOdd ? ' fill-rule="evenodd"' : ''} d="${f.d}"/>`)
    .join('');
  const text = subtitle
    ? `<text x="${num(subtitle.x)}" y="${num(subtitle.baseline)}" text-anchor="middle" ` +
      `font-family="${escapeXml(FONT_STACK)}" font-size="${num(subtitle.fontSize)}" ` +
      `font-weight="${subtitle.weight}" fill="${subtitle.color}">${escapeXml(subtitle.text)}</text>`
    : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}" ` +
    `width="${pixels}" height="${Math.round((pixels * h) / w)}"` +
    `${scene.crispEdges ? ' shape-rendering="crispEdges"' : ''}>` +
    `<rect width="${num(w)}" height="${num(h)}" fill="${scene.background}"/>${paths}${text}</svg>`
  );
}
