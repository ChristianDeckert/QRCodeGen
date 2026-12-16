import {
  drawLogo,
  hasContent,
  loadLogoImage,
  logoBox,
  releaseLogoImage,
  sampleLogo,
  type LogoImage,
  type LogoKind,
  type LogoSample,
  type LogoSettings,
} from './logo.ts';
import { createMatrix, type ErrorCorrection, type QrMatrix } from './qr.ts';
import {
  buildScene,
  drawScene,
  sceneToSvg,
  type LogoStyle,
  type MeasureText,
  type ModuleShape,
  type Scene,
  type StyleSettings,
  type SubtitleSettings,
} from './render.ts';
import { initThemeSwitch } from './theme.ts';
import { verifyScene, type ScanResult } from './verify.ts';
import '@fontsource-variable/inter/wght.css';
import '@fontsource/jetbrains-mono/latin-500.css';

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}
const input = (id: string) => byId<HTMLInputElement>(id);
const select = (id: string) => byId<HTMLSelectElement>(id);

const controls = {
  text: byId<HTMLTextAreaElement>('text'),
  minVersion: input('minVersion'),
  subtitle: input('subtitle'),
  subtitleSize: input('subtitleSize'),
  subtitleColor: input('subtitleColor'),
  logoText: input('logoText'),
  logoFile: input('logoFile'),
  logoColor: input('logoColor'),
  recolor: input('recolor'),
  ignoreWhite: input('ignoreWhite'),
  scale: input('scale'),
  offsetX: input('offsetX'),
  offsetY: input('offsetY'),
  threshold: input('threshold'),
  overlay: input('overlay'),
  lightDotSize: input('lightDotSize'),
  darkColor: input('darkColor'),
  lightColor: input('lightColor'),
  moduleSize: input('moduleSize'),
  logoModuleSize: input('logoModuleSize'),
  tint: input('tint'),
  protectFinders: input('protectFinders'),
  margin: input('margin'),
  keepContrast: input('keepContrast'),
  minContrast: input('minContrast'),
  pngSize: select('pngSize'),
};

const ui = {
  workspace: document.querySelector<HTMLElement>('.workspace')!,
  preview: byId<HTMLCanvasElement>('preview'),
  previewWrap: byId('previewWrap'),
  previewCard: byId('previewCard'),
  meta: byId('meta'),
  scan: byId('scan'),
  messages: byId<HTMLUListElement>('messages'),
  dropzone: byId('dropzone'),
  logoThumb: byId<HTMLImageElement>('logoThumb'),
  logoName: byId('logoName'),
  finderShapeField: byId<HTMLFieldSetElement>('finderShapeField'),
  positionOut: byId<HTMLOutputElement>('positionOut'),
  downloadPng: byId<HTMLButtonElement>('downloadPng'),
  downloadSvg: byId<HTMLButtonElement>('downloadSvg'),
  copyPng: byId<HTMLButtonElement>('copyPng'),
  copyLabel: byId('copyLabel'),
  exportHint: byId('exportHint'),
  minVersionOut: byId<HTMLOutputElement>('minVersionOut'),
  densityHint: byId('densityHint'),
  subtitleOptions: byId('subtitleOptions'),
};

const percent = (v: number) => `${v}%`;
const signedPercent = (v: number) => `${v > 0 ? '+' : ''}${v}%`;
const sliderFormats: [HTMLInputElement, (v: number) => string][] = [
  [controls.scale, percent],
  [controls.threshold, percent],
  [controls.lightDotSize, percent],
  [controls.subtitleSize, percent],
  [controls.moduleSize, percent],
  [controls.logoModuleSize, percent],
  [controls.tint, (v) => (v === 0 ? 'off' : `${v}%`)],
  [controls.margin, (v) => `${v} module${v === 1 ? '' : 's'}`],
  [controls.minContrast, (v) => `${(v / 10).toFixed(1)} : 1`],
];
const colorInputs = [controls.logoColor, controls.darkColor, controls.lightColor, controls.subtitleColor];

type Message = { kind: 'note' | 'warning' | 'error'; text: string };

/** Prints need roughly this much per module to scan reliably from a typical phone distance. */
const PRINT_MM_PER_MODULE = 0.5;

let logoImage: LogoImage | null = null;
/** Version the user picked on the density slider; the slider itself is clamped to what the data needs. */
let requestedVersion = controls.minVersion.valueAsNumber;
let logoLoadError: string | null = null;
let matrixCache: { key: string; matrix: QrMatrix } | null = null;
let sampleCache: { key: string; sample: LogoSample } | null = null;
let scene: Scene | null = null;
let lastPreview: { scene: Scene; matrix: QrMatrix; logo: LogoSettings; margin: number } | null = null;
let renderMessages: Message[] = [];
let scanMessage: Message | null = null;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function checkedValue(name: string): string {
  const checked = document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`);
  if (!checked) throw new Error(`No option is selected for "${name}".`);
  return checked.value;
}

const currentKind = () => checkedValue('kind') as LogoKind;
const currentLogoStyle = () => checkedValue('logoStyle') as LogoStyle;

function readLogo(): LogoSettings {
  return {
    kind: currentKind(),
    text: controls.logoText.value,
    image: logoImage,
    color: controls.logoColor.value,
    recolor: controls.recolor.checked,
    ignoreWhite: controls.ignoreWhite.checked,
    scale: controls.scale.valueAsNumber / 100,
    offsetX: controls.offsetX.valueAsNumber / 100,
    offsetY: controls.offsetY.valueAsNumber / 100,
    threshold: controls.threshold.valueAsNumber / 100,
  };
}

function readStyle(): StyleSettings {
  return {
    darkColor: controls.darkColor.value,
    lightColor: controls.lightColor.value,
    moduleShape: checkedValue('moduleShape') as ModuleShape,
    moduleSize: controls.moduleSize.valueAsNumber / 100,
    logoModuleSize: controls.logoModuleSize.valueAsNumber / 100,
    lightTint: controls.tint.valueAsNumber / 100,
    logoStyle: currentLogoStyle(),
    lightDotSize: controls.lightDotSize.valueAsNumber / 100,
    protectFinders: controls.protectFinders.checked,
    finderShape: checkedValue('finderShape') as ModuleShape,
    margin: controls.margin.valueAsNumber,
    keepContrast: controls.keepContrast.checked,
    minContrast: controls.minContrast.valueAsNumber / 10,
  };
}

function readSubtitle(): SubtitleSettings {
  return {
    text: controls.subtitle.value,
    size: controls.subtitleSize.valueAsNumber / 100,
    color: controls.subtitleColor.value,
    weight: Number(checkedValue('subtitleWeight')),
  };
}

let measureContext: CanvasRenderingContext2D | null = null;
const measureText: MeasureText = (text, font) => {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if (!measureContext) throw new Error('Canvas 2D is not available in this browser.');
  measureContext.font = font;
  const m = measureContext.measureText(text);
  return { width: m.width, ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
};

function getMatrix(text: string, ecl: ErrorCorrection, minVersion: number): QrMatrix {
  const key = `${ecl}\u0000${minVersion}\u0000${text}`;
  if (matrixCache?.key !== key) matrixCache = { key, matrix: createMatrix(text, ecl, minVersion) };
  return matrixCache.matrix;
}

function getSample(logo: LogoSettings, modules: number): LogoSample | null {
  if (!hasContent(logo)) return null;
  const key = JSON.stringify([
    logo.kind,
    logo.text,
    logo.image?.id,
    logo.color,
    logo.ignoreWhite,
    logo.scale,
    logo.offsetX,
    logo.offsetY,
    logo.threshold,
    modules,
  ]);
  if (sampleCache?.key !== key) sampleCache = { key, sample: sampleLogo(logo, modules) };
  return sampleCache.sample;
}

function syncControls(kind: LogoKind) {
  for (const node of document.querySelectorAll<HTMLElement>('[data-kinds]')) {
    node.hidden = !(node.dataset.kinds ?? '').split(' ').includes(kind);
  }
  const logoStyle = currentLogoStyle();
  for (const node of document.querySelectorAll<HTMLElement>('[data-logo-styles]')) {
    node.hidden = !(node.dataset.logoStyles ?? '').split(' ').includes(logoStyle);
  }
  controls.logoColor.disabled = kind === 'image' && !controls.recolor.checked;
  ui.finderShapeField.disabled = !controls.protectFinders.checked;
  controls.minContrast.disabled = !controls.keepContrast.checked;
  ui.subtitleOptions.hidden = controls.subtitle.value.trim() === '';
  for (const [slider, format] of sliderFormats) {
    const output = document.querySelector<HTMLOutputElement>(`output[for="${slider.id}"]`);
    if (output) output.textContent = format(slider.valueAsNumber);
  }
  const x = controls.offsetX.valueAsNumber;
  const y = controls.offsetY.valueAsNumber;
  ui.positionOut.textContent = x === 0 && y === 0 ? 'Centered' : `X ${signedPercent(x)} · Y ${signedPercent(y)}`;
  for (const color of colorInputs) byId(`${color.id}Out`).textContent = color.value;
  for (const slider of document.querySelectorAll<HTMLInputElement>('input[type="range"]')) paintSlider(slider);
}

/** Range inputs have no cross-browser "filled" track part, so the fill comes from a gradient stop. */
function paintSlider(slider: HTMLInputElement) {
  const min = Number(slider.min);
  const span = Number(slider.max) - min;
  const share = span > 0 ? (slider.valueAsNumber - min) / span : 0;
  slider.style.setProperty('--p', `${(share * 100).toFixed(2)}%`);
}

function showMessages() {
  const all = scanMessage ? [...renderMessages, scanMessage] : renderMessages;
  ui.messages.replaceChildren(
    ...all.map(({ kind, text }) => {
      const item = document.createElement('li');
      item.className = kind;
      item.textContent = text;
      return item;
    }),
  );
}

function setExportEnabled(enabled: boolean) {
  ui.downloadPng.disabled = !enabled;
  ui.downloadSvg.disabled = !enabled;
  ui.copyPng.disabled = !enabled;
}

function setScanChip(state: 'pending' | 'ok' | 'bad', label: string) {
  ui.scan.className = `chip${state === 'pending' ? '' : ` ${state}`}`;
  ui.scan.textContent = label;
}

function showFailure(text: string) {
  scene = null;
  lastPreview = null;
  renderMessages = [{ kind: 'error', text }];
  scanMessage = null;
  ui.preview.classList.add('stale');
  ui.meta.textContent = '';
  ui.exportHint.textContent = '';
  setScanChip('bad', 'No code');
  setExportEnabled(false);
  cancelVerify();
  showMessages();
}

/** The preview never grows past this width, so large screens keep a calm, card-sized code. */
const PREVIEW_MAX_WIDTH = 600;

function drawPreview(current: Scene, matrix: QrMatrix, logo: LogoSettings, margin: number) {
  const wrap = ui.previewWrap;
  const card = ui.previewCard;
  const cardStyle = getComputedStyle(card);
  const padX = parseFloat(cardStyle.paddingLeft) + parseFloat(cardStyle.paddingRight);
  const padY = parseFloat(cardStyle.paddingTop) + parseFloat(cardStyle.paddingBottom);
  card.style.background = current.background;
  const maxWidth = Math.max(160, Math.min(wrap.clientWidth - padX, PREVIEW_MAX_WIDTH));
  const maxHeight = Math.max(160, wrap.clientHeight - padY);
  const dpr = window.devicePixelRatio || 1;
  const modulePixels = Math.max(
    1,
    Math.floor(Math.min(maxWidth / current.width, maxHeight / current.height) * dpr),
  );
  const canvas = ui.preview;
  canvas.width = Math.round(current.width * modulePixels);
  canvas.height = Math.round(current.height * modulePixels);
  canvas.style.width = `${canvas.width / dpr}px`;
  canvas.style.height = `${canvas.height / dpr}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  drawScene(ctx, current, modulePixels);

  if (controls.overlay.checked && hasContent(logo)) {
    const box = logoBox(logo, matrix.size * modulePixels);
    const x = margin * modulePixels + box.x;
    const y = margin * modulePixels + box.y;
    ctx.save();
    ctx.globalAlpha = 0.3;
    drawLogo(ctx, logo, x, y, box.size);
    ctx.restore();
    ctx.save();
    ctx.setLineDash([6 * dpr, 5 * dpr]);
    ctx.lineWidth = dpr;
    ctx.strokeStyle = 'rgb(61 123 255 / 0.9)';
    ctx.strokeRect(x, y, box.size, box.size);
    ctx.restore();
  }
}

function render() {
  const kind = currentKind();
  syncControls(kind);

  const text = controls.text.value;
  if (text.length === 0) {
    showFailure('Enter some text or a URL to encode.');
    return;
  }
  let matrix: QrMatrix;
  try {
    matrix = getMatrix(text, checkedValue('ecl') as ErrorCorrection, requestedVersion);
  } catch (error) {
    const message = errorMessage(error);
    showFailure(
      /too big/i.test(message)
        ? 'That is more data than a QR code can hold at this error correction level. Shorten the text or lower the level.'
        : `The QR code could not be generated: ${message}`,
    );
    return;
  }

  showDensity(matrix);
  const messages: Message[] = [];
  const logo = readLogo();
  if (logoLoadError) messages.push({ kind: 'error', text: logoLoadError });
  if (logo.kind === 'image' && !logo.image && !logoLoadError) {
    messages.push({ kind: 'note', text: 'Upload, drop or paste an image to use it as the logo.' });
  }
  let sample: LogoSample | null = null;
  try {
    sample = getSample(logo, matrix.size);
  } catch (error) {
    console.error(error);
    messages.push({ kind: 'error', text: `The logo could not be read, so it is not applied: ${errorMessage(error)}` });
  }

  const style = readStyle();
  scene = buildScene({
    matrix,
    sample,
    logoColor: logo.color,
    useSampledColors: logo.kind === 'text' || (logo.kind === 'image' && !logo.recolor),
    style,
    subtitle: readSubtitle(),
    measureText,
  });
  if (sample && scene.logoModules === 0) {
    messages.push({ kind: 'note', text: 'The logo does not cover any dark module. Make it larger or lower the edge coverage.' });
  }
  messages.push(...scene.warnings.map((text): Message => ({ kind: 'warning', text })));
  messages.push(...scene.notes.map((text): Message => ({ kind: 'note', text })));
  renderMessages = messages;

  lastPreview = { scene, matrix, logo, margin: style.margin };
  drawPreview(scene, matrix, logo, style.margin);
  ui.preview.classList.remove('stale');
  ui.meta.textContent =
    `Version ${matrix.version} · ${matrix.size} × ${matrix.size} modules` +
    (sample ? ` · ${scene.logoModules.toLocaleString('en-US')} in logo colors` : '');
  const exportScale = exportModulePixels(scene);
  ui.exportHint.textContent =
    `PNG is ${Math.round(scene.width * exportScale)} × ${Math.round(scene.height * exportScale)} px, ` +
    `so every module covers whole pixels. SVG scales to any size.`;
  setExportEnabled(true);
  scheduleVerify(scene, text);
  showMessages();
}

function showDensity(matrix: QrMatrix) {
  controls.minVersion.min = String(matrix.minimalVersion);
  controls.minVersion.value = String(matrix.version);
  const smallest = matrix.version === matrix.minimalVersion;
  ui.minVersionOut.textContent = `${matrix.size} × ${matrix.size}${smallest ? ' · smallest' : ''}`;
  paintSlider(controls.minVersion);
  const printCm = ((matrix.size + 2 * controls.margin.valueAsNumber) * PRINT_MM_PER_MODULE) / 10;
  ui.densityHint.textContent = `Finer logo detail, larger print. Print it at least ${printCm.toFixed(1)} cm wide.`;
}

let frame = 0;
function scheduleRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
}

let previewFrame = 0;
function scheduleRedraw() {
  if (previewFrame) return;
  previewFrame = requestAnimationFrame(() => {
    previewFrame = 0;
    if (lastPreview) drawPreview(lastPreview.scene, lastPreview.matrix, lastPreview.logo, lastPreview.margin);
  });
}

let verifyTimer = 0;
function cancelVerify() {
  window.clearTimeout(verifyTimer);
}

const LOW_HEADROOM = 0.3;

function showScanResult(result: ScanResult) {
  switch (result.status) {
    case 'ok': {
      const headroom = result.headroom === null ? null : Math.round(result.headroom * 100);
      setScanChip('ok', headroom === null ? 'Scans' : `Scans · ${headroom}% headroom`);
      scanMessage =
        result.headroom !== null && result.headroom < LOW_HEADROOM
          ? {
              kind: 'warning',
              text: `The code only just decodes: ${headroom}% of its error correction is left. Print or camera blur may push it over.`,
            }
          : null;
      break;
    }
    case 'unreadable':
      setScanChip('bad', 'Does not scan');
      scanMessage = {
        kind: 'warning',
        text: 'The test decoder could not read this code. Raise the contrast, use a smaller logo or less tint, or keep the corner markers.',
      };
      break;
    case 'mismatch':
      setScanChip('bad', 'Reads wrong');
      scanMessage = { kind: 'warning', text: `The test decoder read different content: "${result.decoded}".` };
      break;
  }
}

function scheduleVerify(current: Scene, text: string) {
  cancelVerify();
  setScanChip('pending', 'Checking…');
  verifyTimer = window.setTimeout(async () => {
    if (scene !== current) return;
    try {
      const result = await verifyScene(current, text);
      if (scene !== current) return;
      showScanResult(result);
    } catch (error) {
      if (scene !== current) return;
      console.error(error);
      setScanChip('bad', 'Check failed');
      scanMessage = { kind: 'error', text: `The scan check could not run: ${errorMessage(error)}` };
    }
    showMessages();
  }, 200);
}

function exportModulePixels(current: Scene): number {
  return Math.max(1, Math.round(Number(controls.pngSize.value) / current.width));
}

function renderExportCanvas(current: Scene): HTMLCanvasElement {
  const scale = exportModulePixels(current);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(current.width * scale);
  canvas.height = Math.round(current.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  drawScene(ctx, current, scale);
  return canvas;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed.'))), 'image/png'),
  );
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function flashLabel(label: HTMLElement, text: string) {
  const original = label.dataset.label ?? label.textContent ?? '';
  label.dataset.label = original;
  label.textContent = text;
  setTimeout(() => (label.textContent = original), 1400);
}

function reportExportError(action: string, error: unknown) {
  console.error(error);
  renderMessages = [...renderMessages, { kind: 'error', text: `${action} failed: ${errorMessage(error)}` }];
  showMessages();
}

ui.downloadPng.addEventListener('click', async () => {
  if (!scene) return;
  try {
    download(await canvasToPng(renderExportCanvas(scene)), 'qr-code.png');
  } catch (error) {
    reportExportError('PNG download', error);
  }
});

ui.downloadSvg.addEventListener('click', () => {
  if (!scene) return;
  const svg = sceneToSvg(scene, Number(controls.pngSize.value));
  download(new Blob([svg], { type: 'image/svg+xml' }), 'qr-code.svg');
});

ui.copyPng.addEventListener('click', async () => {
  if (!scene) return;
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error('this browser does not allow copying images');
    }
    // Safari only keeps the user gesture if the blob is handed over as a pending promise.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasToPng(renderExportCanvas(scene)) })]);
    flashLabel(ui.copyLabel, 'Copied');
  } catch (error) {
    reportExportError('Copying the image', error);
  }
});

async function useLogoFile(file: File) {
  try {
    const image = await loadLogoImage(file);
    if (logoImage) releaseLogoImage(logoImage);
    logoImage = image;
    logoLoadError = null;
    ui.logoThumb.src = image.element.src;
    ui.logoThumb.hidden = false;
    ui.logoName.textContent = image.name;
    const radio = document.querySelector<HTMLInputElement>('input[name="kind"][value="image"]');
    if (radio) radio.checked = true;
  } catch (error) {
    console.error(error);
    logoLoadError = errorMessage(error);
  }
  scheduleRender();
}

function firstImageFile(files: FileList | undefined | null): File | null {
  return Array.from(files ?? []).find((file) => file.type.startsWith('image/')) ?? null;
}

controls.minVersion.addEventListener('input', () => {
  requestedVersion = controls.minVersion.valueAsNumber;
});

controls.logoFile.addEventListener('change', () => {
  const file = controls.logoFile.files?.[0];
  if (file) void useLogoFile(file);
  controls.logoFile.value = '';
});

window.addEventListener('dragover', (event) => {
  event.preventDefault();
  ui.dropzone.classList.add('dragging');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) ui.dropzone.classList.remove('dragging');
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  ui.dropzone.classList.remove('dragging');
  const file = firstImageFile(event.dataTransfer?.files);
  if (file) void useLogoFile(file);
  else if (event.dataTransfer?.files.length) {
    logoLoadError = 'Only image files can be used as a logo.';
    scheduleRender();
  }
});
window.addEventListener('paste', (event) => {
  const file = firstImageFile(event.clipboardData?.files);
  if (!file) return;
  event.preventDefault();
  void useLogoFile(file);
});

initThemeSwitch(document.querySelectorAll<HTMLInputElement>('input[name="theme"]'));
ui.workspace.addEventListener('input', scheduleRender);
ui.workspace.addEventListener('change', scheduleRender);
controls.pngSize.addEventListener('change', scheduleRender);
new ResizeObserver(scheduleRedraw).observe(ui.previewWrap);
render();
