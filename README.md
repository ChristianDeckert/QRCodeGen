# Logo QR

A browser-based QR code generator that lays a logo over the code and paints every module under the
logo in the logo's color. Everything runs client-side; nothing is uploaded. Fonts and the scan
decoder are bundled, so the page makes no outside requests.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Node's built-in runner)
npm run build      # type-check + production bundle in dist/
```

## Features

- **Logo sources:** circle, ring, heart, star, any text or emoji, or your own image (upload, drag and
  drop anywhere, or paste). Multi-color images keep their colors module by module.
- **Logo styles:** *Colored modules* recolors only the dark modules under the logo. *Solid fill* paints
  the whole logo area and keeps a light dot in the center of each light module. Scanners read module
  centers, so the logo shows as a solid shape without adding errors. Timing and alignment patterns
  stay standard so phones can still lock on.
- **Module density:** force a larger QR version (up to 177×177) to draw the logo in finer detail. The
  hint shows the smallest print width for the current density (about 0.5 mm per module).
- **Subtitle (optional):** one line of text below the code, with size, color and weight controls. It
  sits past the full quiet zone, shrinks to fit the code's width, and is part of the scan check and
  every export. In SVG it stays live text, so its final look depends on the fonts where it's opened.
- **Placement:** size, horizontal/vertical offset, and *edge coverage*, the share of a module the logo
  must cover before the module is colored.
- **Styling:** module and background colors, square/rounded/dot modules, a separate module size under
  the logo, an optional tint behind the logo, corner marker shape, and quiet zone width.
- **Scannability:** logo colors too light to scan are darkened (hue kept) to a minimum contrast ratio.
  Each design is decoded with ZXing as you edit, and the result shows how much error correction is
  left.
- **Export:** PNG (whole pixels per module), SVG (one path per color), or copy to clipboard.
- **Themes:** Auto follows the system's light or dark setting; Dark and Bright pin one. The choice is
  remembered in the browser.

## How it works

| File | Role |
| --- | --- |
| `src/qr.ts` | Builds the module matrix with [`qrcode`](https://www.npmjs.com/package/qrcode). |
| `src/logo.ts` | Rasterizes the logo at 8×8 samples per module. A module counts as covered once enough samples are opaque; its color is the dominant color bucket, so edges between two logo colors stay crisp instead of blending. |
| `src/render.ts` | Turns matrix + logo sample into a *scene*: one SVG path per color, layered tint → modules → corner markers. The same scene draws to canvas (`Path2D`) and serializes to SVG. |
| `src/color.ts` | WCAG luminance and contrast, plus hue-preserving darken/lighten to a target ratio. |
| `src/verify.ts` | Renders the scene and decodes it with [`zxing-wasm`](https://www.npmjs.com/package/zxing-wasm). The WASM file is bundled, not fetched from a CDN. |
| `src/main.ts` | UI wiring, caching, preview, and export. |
| `src/theme.ts` | Auto/Dark/Bright switch. Colors are `light-dark()` tokens in `src/style.css`, so Auto needs no script. |

The corner markers are drawn in the module color by default. Keeping them dark is the most reliable
way to stay scannable with large or light logos.

## Deploy to GitHub Pages

The build is a static site with relative asset paths, so it works under any repository name.
`.github/workflows/deploy.yml` tests, builds and publishes on every push to `main`.

1. Push the project to a GitHub repository with `main` as the default branch.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to `main`, or run the workflow by hand from the **Actions** tab. The site appears at
   `https://<user>.github.io/<repo>/`.

Any other static host works too: run `npm run build` and upload `dist/`.
