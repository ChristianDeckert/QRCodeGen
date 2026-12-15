import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contrastRatio, darkenToContrast, lightenToContrast, parseHex, toHex, type RGB } from './color.ts';
import type { LogoSample } from './logo.ts';
import { createMatrix, isFinderCell } from './qr.ts';
import { buildScene, sceneToSvg, type MeasureText, type SceneInput, type StyleSettings } from './render.ts';

const white: RGB = [255, 255, 255];

const style: StyleSettings = {
  darkColor: '#000000',
  lightColor: '#ffffff',
  moduleShape: 'square',
  moduleSize: 1,
  logoModuleSize: 1,
  lightTint: 0,
  logoStyle: 'dots',
  lightDotSize: 0.45,
  protectFinders: true,
  finderShape: 'square',
  margin: 4,
  keepContrast: true,
  minContrast: 3,
};

/** A font whose glyphs are all 0.5 em wide, with 0.9 em ascent and 0.25 em descent. */
const fakeMeasure: MeasureText = (text, font) => {
  const px = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1]);
  return { width: text.length * px * 0.5, ascent: px * 0.9, descent: px * 0.25 };
};
const noSubtitle = { text: '', size: 0.08, color: '#000000', weight: 600 };

function build(input: Omit<SceneInput, 'subtitle' | 'measureText'> & Partial<SceneInput>) {
  return buildScene({ subtitle: noSubtitle, measureText: fakeMeasure, ...input });
}

/** Covers every module (finders included) with a single color. */
function fullSample(size: number, color: number): LogoSample {
  return { covered: new Uint8Array(size * size).fill(1), colors: new Uint32Array(size * size).fill(color) };
}

describe('color', () => {
  it('round-trips hex', () => {
    assert.equal(toHex(parseHex('#E0312B')), '#e0312b');
    assert.throws(() => parseHex('red'));
  });

  it('measures WCAG contrast', () => {
    assert.ok(Math.abs(contrastRatio([0, 0, 0], white) - 21) < 1e-9);
    assert.equal(contrastRatio(white, white), 1);
  });

  it('darkens a light color until it reaches the ratio, keeping dark ones', () => {
    const yellow: RGB = [255, 199, 44];
    const result = darkenToContrast(yellow, white, 3);
    assert.ok(result.adjusted);
    assert.ok(contrastRatio(result.color, white) >= 3);
    assert.ok(result.color[0] > result.color[1] && result.color[1] > result.color[2], 'hue order is kept');

    const navy: RGB = [20, 30, 90];
    assert.deepEqual(darkenToContrast(navy, white, 3), { color: navy, adjusted: false, reachable: true });
  });

  it('reports an unreachable ratio', () => {
    assert.equal(darkenToContrast([200, 0, 0], [20, 20, 20], 3).reachable, false);
  });

  it('lightens a tint away from a dark color', () => {
    const red: RGB = [180, 20, 20];
    const result = lightenToContrast([230, 120, 120], red, 3);
    assert.ok(contrastRatio(result.color, red) >= 3);
  });
});

describe('qr matrix', () => {
  it('builds a symbol whose size matches its version with dark finder corners', () => {
    const matrix = createMatrix('https://example.com', 'H');
    assert.equal(matrix.size, 17 + 4 * matrix.version);
    for (const [x, y] of [
      [0, 0],
      [matrix.size - 1, 0],
      [0, matrix.size - 1],
    ]) {
      assert.equal(matrix.dark[y * matrix.size + x], 1);
    }
    assert.ok(isFinderCell(matrix.size, 7, 7));
    assert.ok(!isFinderCell(matrix.size, 8, 8));
    assert.equal(matrix.reserved[0], 1, 'finder modules are function patterns');
  });

  it('grows to the requested version but never below what the data needs', () => {
    const dense = createMatrix('hello', 'M', 10);
    assert.equal(dense.version, 10);
    assert.equal(dense.minimalVersion, 1);
    assert.equal(dense.size, 57);
    const long = createMatrix('x'.repeat(200), 'H', 2);
    assert.equal(long.version, long.minimalVersion);
    assert.ok(long.version > 2);
  });
});

describe('buildScene', () => {
  const matrix = createMatrix('hello', 'M');
  const darkCount = matrix.dark.reduce((sum, v) => sum + v, 0);
  const finderDark = (() => {
    let n = 0;
    for (let y = 0; y < matrix.size; y++)
      for (let x = 0; x < matrix.size; x++) if (isFinderCell(matrix.size, x, y)) n += matrix.dark[y * matrix.size + x];
    return n;
  })();

  it('draws a plain code without a logo', () => {
    const scene = build({ matrix, sample: null, logoColor: '#ff0000', useSampledColors: false, style });
    assert.equal(scene.width, matrix.size + 8);
    assert.equal(scene.height, scene.width);
    assert.equal(scene.subtitle, null);
    assert.equal(scene.logoModules, 0);
    assert.deepEqual(
      scene.fills.map((f) => f.color),
      ['#000000', '#000000'],
    );
    assert.ok(scene.fills[1].evenOdd, 'finders use even-odd');
  });

  it('colors dark modules under the logo and leaves protected finders alone', () => {
    const sample = fullSample(matrix.size, 0xcc0000);
    const scene = build({ matrix, sample, logoColor: '#cc0000', useSampledColors: false, style });
    assert.equal(scene.logoModules, darkCount - finderDark);
    assert.deepEqual(
      scene.fills.map((f) => f.color),
      ['#cc0000', '#000000'],
    );
  });

  it('colors finders too when they are not protected', () => {
    const sample = fullSample(matrix.size, 0xcc0000);
    const scene = build({
      matrix,
      sample,
      logoColor: '#cc0000',
      useSampledColors: false,
      style: { ...style, protectFinders: false },
    });
    assert.equal(scene.logoModules, darkCount);
    assert.deepEqual(
      scene.fills.map((f) => f.color),
      ['#cc0000'],
    );
  });

  it('uses per-module sampled colors and darkens ones that are too light', () => {
    const sample = fullSample(matrix.size, 0xffd400);
    const scene = build({ matrix, sample, logoColor: '#000000', useSampledColors: true, style });
    const logoFill = scene.fills[0];
    assert.notEqual(logoFill.color, '#ffd400');
    assert.ok(contrastRatio(parseHex(logoFill.color), white) >= 3);
    assert.equal(scene.notes.length, 1);
  });

  it('keeps light colors when contrast enforcement is off', () => {
    const sample = fullSample(matrix.size, 0xffd400);
    const scene = build({
      matrix,
      sample,
      logoColor: '#000000',
      useSampledColors: true,
      style: { ...style, keepContrast: false },
    });
    assert.equal(scene.fills[0].color, '#ffd400');
    assert.match(scene.warnings[0], /less than 3\.0:1/);
  });

  it('paints a tint layer beneath the modules', () => {
    const sample = fullSample(matrix.size, 0x0044cc);
    const scene = build({
      matrix,
      sample,
      logoColor: '#0044cc',
      useSampledColors: false,
      style: { ...style, lightTint: 0.3 },
    });
    assert.equal(scene.fills.length, 3);
    const [tint, modules] = scene.fills;
    assert.equal(modules.color, '#0044cc');
    assert.ok(contrastRatio(parseHex(tint.color), parseHex(modules.color)) >= 3);
  });

  it('fills the logo area and punches light dots only into light data modules', () => {
    const sample = fullSample(matrix.size, 0x0044cc);
    const scene = build({
      matrix,
      sample,
      logoColor: '#0044cc',
      useSampledColors: false,
      style: { ...style, logoStyle: 'fill', lightTint: 0.5 },
    });
    let filled = 0;
    let lightData = 0;
    for (let y = 0; y < matrix.size; y++) {
      for (let x = 0; x < matrix.size; x++) {
        if (isFinderCell(matrix.size, x, y)) continue;
        const i = y * matrix.size + x;
        if (matrix.reserved[i] && !matrix.dark[i]) continue;
        filled++;
        if (!matrix.dark[i]) lightData++;
      }
    }
    assert.deepEqual(
      scene.fills.map((f) => f.color),
      ['#0044cc', '#ffffff', '#000000'],
      'logo fill, light dots, finders; the tint is ignored',
    );
    assert.equal(scene.logoModules, filled);
    assert.equal(scene.fills[1].d.split('M').length - 1, lightData);
  });

  it('warns about low and inverted contrast', () => {
    const low = build({
      matrix,
      sample: null,
      logoColor: '#000000',
      useSampledColors: false,
      style: { ...style, darkColor: '#bbbbbb' },
    });
    assert.match(low.warnings[0], /contrast/);
    const inverted = build({
      matrix,
      sample: null,
      logoColor: '#000000',
      useSampledColors: false,
      style: { ...style, darkColor: '#ffffff', lightColor: '#000000' },
    });
    assert.match(inverted.warnings[0], /inverted/);
  });

  it('adds a subtitle band below the quiet zone', () => {
    const scene = build({
      matrix,
      sample: null,
      logoColor: '#000000',
      useSampledColors: false,
      style,
      subtitle: { ...noSubtitle, text: '  Scan me  ' },
    });
    const subtitle = scene.subtitle;
    assert.ok(subtitle);
    assert.equal(subtitle.text, 'Scan me');
    assert.equal(subtitle.x, scene.width / 2);
    assert.ok(Math.abs(subtitle.fontSize - 0.08 * scene.width) < 1e-9);
    const glyphTop = subtitle.baseline - subtitle.fontSize * 0.9;
    assert.ok(Math.abs(glyphTop - (4 + matrix.size + 4)) < 1e-9, 'the full quiet zone stays clear');
    assert.ok(Math.abs(scene.height - (subtitle.baseline + subtitle.fontSize * 0.25 + 4)) < 1e-9);
    assert.deepEqual(scene.notes, []);
  });

  it('shrinks a subtitle that is wider than the code', () => {
    const scene = build({
      matrix,
      sample: null,
      logoColor: '#000000',
      useSampledColors: false,
      style,
      subtitle: { ...noSubtitle, text: 'x'.repeat(60), size: 0.16 },
    });
    assert.ok(scene.subtitle);
    assert.ok(Math.abs(60 * scene.subtitle.fontSize * 0.5 - (matrix.size + 4)) < 1e-9);
    assert.match(scene.notes[0], /smaller/);
  });

  it('serializes the subtitle to escaped SVG text with a matching aspect ratio', () => {
    const scene = build({
      matrix,
      sample: null,
      logoColor: '#000000',
      useSampledColors: false,
      style,
      subtitle: { ...noSubtitle, text: 'Tom & <Jerry>' },
    });
    const svg = sceneToSvg(scene, 500);
    assert.match(svg, /<text [^>]*text-anchor="middle"[^>]*>Tom &#38; &#60;Jerry&#62;<\/text>/);
    assert.match(svg, new RegExp(`height="${Math.round((500 * scene.height) / scene.width)}"`));
    assert.match(svg, /font-family="ui-sans-serif, system-ui, -apple-system, &#34;Segoe UI&#34;/);
  });

  it('serializes to SVG', () => {
    const scene = build({ matrix, sample: null, logoColor: '#000000', useSampledColors: false, style });
    const svg = sceneToSvg(scene, 512);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 29 29" width="512"/);
    assert.match(svg, /shape-rendering="crispEdges"/);
    assert.match(svg, /fill-rule="evenodd"/);
  });
});
