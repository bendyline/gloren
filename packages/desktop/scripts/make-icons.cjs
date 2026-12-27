// Draws assets/icon.svg as icon.png and icon.ico. Run it with Electron, which does the drawing:
//   pnpm --filter gloren-desktop exec electron scripts/make-icons.cjs
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { BrowserWindow, app } = require('electron');

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const assets = join(__dirname, '..', 'assets');

/** An .ico file is a list of pictures, which may be PNG files. */
function ico(pictures) {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let offset = head.length;
  for (const [index, { size, data }] of pictures.entries()) {
    const at = 6 + 16 * index;
    // 256 does not fit a byte, and is written as 0.
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  }
  return Buffer.concat([head, ...pictures.map(({ data }) => data)]);
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const svg = readFileSync(join(assets, 'icon.svg')).toString('base64');
  const draw = async (size) => {
    const url = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = 'data:image/svg+xml;base64,${svg}';
      await image.decode();
      const canvas = new OffscreenCanvas(${size}, ${size});
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    })()`);
    return Buffer.from(url, 'base64');
  };
  const pictures = [];
  for (const size of SIZES) pictures.push({ size, data: await draw(size) });
  writeFileSync(join(assets, 'icon.ico'), ico(pictures));
  writeFileSync(join(assets, 'icon.png'), await draw(512));
  app.quit();
});
