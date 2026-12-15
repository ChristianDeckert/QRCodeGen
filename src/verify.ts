import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { drawScene, type Scene } from './render.ts';

// The library loads its WASM from a public CDN unless told otherwise; serve the bundled copy instead.
prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
});

export type ScanResult =
  | { status: 'ok'; /** Share of error correction left unused, 0…1, if the decoder reports it. */ headroom: number | null }
  | { status: 'unreadable' }
  | { status: 'mismatch'; decoded: string };

let canvas: HTMLCanvasElement | null = null;

function parseHeadroom(extra: string): number | null {
  if (!extra) return null;
  try {
    const value = (JSON.parse(extra) as { UEC?: unknown }).UEC;
    return typeof value === 'number' ? value : null;
  } catch (error) {
    console.warn('Unexpected decoder metadata', extra, error);
    return null;
  }
}

/** Rasterizes the scene and runs it through ZXing, the decoder behind many phone scanners. */
export async function verifyScene(scene: Scene, expected: string): Promise<ScanResult> {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  const modulePixels = Math.max(3, Math.min(8, Math.floor(1000 / Math.max(scene.width, scene.height))));
  canvas.width = Math.round(scene.width * modulePixels);
  canvas.height = Math.round(scene.height * modulePixels);
  drawScene(ctx, scene, modulePixels);
  const results = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
    formats: ['QRCode'],
    tryHarder: true,
    tryInvert: true,
    maxNumberOfSymbols: 1,
  });
  const result = results.find((r) => r.isValid);
  if (!result) return { status: 'unreadable' };
  // The encoder writes byte mode as UTF-8, so the raw bytes are the most faithful comparison.
  const decoded = new TextDecoder().decode(result.bytes);
  if (decoded !== expected && result.text !== expected) return { status: 'mismatch', decoded };
  return { status: 'ok', headroom: parseHeadroom(result.extra) };
}
