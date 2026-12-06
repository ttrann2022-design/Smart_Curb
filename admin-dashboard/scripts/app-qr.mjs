// Builds the landing page's "Get the driver app" QR code as SVG path data, at build
// time, with the local qrcode package: no outside service, and no QR library in the
// browser bundle. vite.config.js serves the result as the module "virtual:app-qr".
//   npm run test:landing   decodes it and checks it holds APP_DOWNLOAD_URL
import QRCode from "qrcode";
import { APP_DOWNLOAD_URL } from "../src/landing/appLink.js";

// The light border every QR code needs around it, in modules (the standard asks for 4).
export const QUIET_ZONE = 4;
// Medium error correction: survives a little glare or blur on a screen.
export const ERROR_CORRECTION = "M";
// Dark modules on white: the highest contrast, and what every scanner expects.
export const DARK = "#000000";
export const LIGHT = "#FFFFFF";

// { text, size, path }: size is the full width in modules, quiet zone included;
// path draws every dark module as runs along each row ("M x y h n v1 h -n z").
export function qrPath(text, { margin = QUIET_ZONE, errorCorrectionLevel = ERROR_CORRECTION } = {}) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel });
  const n = modules.size;
  let path = "";
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!modules.get(y, x)) { x++; continue; }
      let run = 1;
      while (x + run < n && modules.get(y, x + run)) run++;
      path += `M${x + margin} ${y + margin}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return { text, size: n + 2 * margin, path, dark: DARK, light: LIGHT };
}

export const appQr = () => qrPath(APP_DOWNLOAD_URL);

// Vite plugin: `import appQr from "virtual:app-qr"` gives { text, size, path, dark, light }.
export function appQrPlugin() {
  const id = "virtual:app-qr";
  const resolved = `\0${id}`;
  return {
    name: "app-qr",
    resolveId: (source) => (source === id ? resolved : null),
    load: (loadId) => (loadId === resolved ? `export default ${JSON.stringify(appQr())};` : null),
  };
}
