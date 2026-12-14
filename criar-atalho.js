// Gera o ícone do app e cria os atalhos (Área de Trabalho e Menu Iniciar), prontos para fixar na barra de tarefas.
// Rodar com: npx electron criar-atalho.js
const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ID_APP = 'Katarina.Canvas'; // o mesmo de app.setAppUserModelId no main.js

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect x="8" y="8" width="240" height="240" rx="52" fill="#151822"/>
  <path d="M96 128 C140 128 140 76 180 76 M96 128 C140 128 140 180 180 180" stroke="#5a6078" stroke-width="10" fill="none" stroke-linecap="round"/>
  <path d="M84 84 L128 128 L84 172 L40 128 Z" fill="#c792ea"/>
  <circle cx="186" cy="76" r="26" fill="#82aaff"/>
  <circle cx="186" cy="180" r="26" fill="#f78c6c"/>
</svg>`;

// ICO com a imagem PNG embutida (aceito pelo Windows Vista em diante).
function pngParaIco(png) {
  const cab = Buffer.alloc(22);
  cab.writeUInt16LE(0, 0);
  cab.writeUInt16LE(1, 2); // tipo: ícone
  cab.writeUInt16LE(1, 4); // uma imagem
  cab.writeUInt8(0, 6); // 0 = 256 px
  cab.writeUInt8(0, 7);
  cab.writeUInt8(0, 8);
  cab.writeUInt8(0, 9);
  cab.writeUInt16LE(1, 10);
  cab.writeUInt16LE(32, 12);
  cab.writeUInt32LE(png.length, 14);
  cab.writeUInt32LE(22, 18);
  return Buffer.concat([cab, png]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 256, height: 256, frame: false, transparent: true,
    webPreferences: { offscreen: true },
  });
  await win.loadURL(`data:text/html,<body style="margin:0;background:transparent">${encodeURIComponent(SVG)}</body>`);
  await new Promise((r) => setTimeout(r, 500));
  const img = (await win.webContents.capturePage()).resize({ width: 256, height: 256, quality: 'best' });
  const png = img.toPNG();
  const pngPath = path.join(__dirname, 'icone.png');
  const icoPath = path.join(__dirname, 'icone.ico');
  fs.writeFileSync(pngPath, png);
  fs.writeFileSync(icoPath, pngParaIco(png));

  const opcoes = {
    target: process.execPath,
    args: `"${__dirname}"`,
    cwd: __dirname,
    icon: icoPath,
    iconIndex: 0,
    appUserModelId: ID_APP,
    description: 'Katarina Canvas',
  };
  const destinos = [
    path.join(os.homedir(), 'Desktop', 'Katarina Canvas.lnk'),
    path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Katarina Canvas.lnk'),
  ];
  for (const d of destinos) {
    const ok = shell.writeShortcutLink(d, fs.existsSync(d) ? 'replace' : 'create', opcoes);
    console.log(ok ? 'atalho:' : 'FALHOU:', d);
  }
  console.log('icone:', icoPath, `${png.length} bytes`);
  app.quit();
});
