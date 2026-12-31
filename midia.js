// Vídeos, imagens e áudios no canvas. A página não lê o disco: cada arquivo mostrado é liberado aqui e servido
// pelo endereço kc-midia://arquivo/<caminho>, com Range (sem isso o vídeo não deixa pular para outro ponto).
const { protocol, ipcMain, dialog, shell, app } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { EH_MIDIA } = require('./conversa.js');

const TIPOS = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg',
};
const liberados = new Set();
const mimeDe = (p) => TIPOS[path.extname(p).slice(1).toLowerCase()];

protocol.registerSchemesAsPrivileged([{ scheme: 'kc-midia', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);

function info(caminho) {
  const abs = path.resolve(String(caminho || ''));
  if (!EH_MIDIA.test(abs)) return null;
  let st;
  try { st = fs.statSync(abs); } catch { return null; }
  if (!st.isFile()) return null;
  liberados.add(abs);
  return {
    caminho: abs, nome: path.basename(abs), tipo: mimeDe(abs).split('/')[0], mtime: st.mtimeMs,
    // ?v= muda quando o arquivo é gravado de novo no mesmo lugar: a página não mostra a versão velha.
    url: `kc-midia://arquivo/${Buffer.from(abs).toString('base64url')}?v=${Math.round(st.mtimeMs)}`,
  };
}

function servir(req) {
  const abs = Buffer.from(new URL(req.url).pathname.slice(1), 'base64url').toString();
  if (!liberados.has(abs)) return new Response('não liberado', { status: 403 });
  let tam;
  try { tam = fs.statSync(abs).size; } catch { return new Response('não encontrado', { status: 404 }); }
  const cabecalhos = { 'Content-Type': mimeDe(abs), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  const faixa = (req.headers.get('range') || '').match(/^bytes=(\d*)-(\d*)$/);
  let ini = 0;
  let fim = tam - 1;
  if (faixa) {
    if (faixa[1]) { ini = Number(faixa[1]); if (faixa[2]) fim = Math.min(fim, Number(faixa[2])); }
    else if (faixa[2]) ini = Math.max(0, tam - Number(faixa[2]));
    if (ini > fim) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${tam}` } });
    cabecalhos['Content-Range'] = `bytes ${ini}-${fim}/${tam}`;
  }
  cabecalhos['Content-Length'] = String(tam ? fim - ini + 1 : 0);
  const corpo = tam ? Readable.toWeb(fs.createReadStream(abs, { start: ini, end: fim })) : '';
  return new Response(corpo, { status: faixa ? 206 : 200, headers: cabecalhos });
}

// Imagem que veio da página (quadro do vídeo comentado, print colado no chat): vira arquivo, para a sessão ler.
function guardarImagem(pasta, nome, bytes) {
  const dir = path.join(app.getPath('userData'), pasta);
  fs.mkdirSync(dir, { recursive: true });
  const abs = path.join(dir, `${Date.now()}-${String(nome || 'imagem').replace(/[^\w.-]+/g, '-').slice(0, 80)}`);
  fs.writeFileSync(abs, Buffer.from(bytes));
  return abs;
}

function iniciar(pegarJanela) {
  protocol.handle('kc-midia', servir);
  ipcMain.handle('midia:info', (_e, caminho) => info(caminho));
  ipcMain.handle('midia:quadro', (_e, bytes, nome) => guardarImagem('quadros', nome, bytes));
  ipcMain.handle('midia:colar', (_e, bytes, nome) => guardarImagem('colados', nome, bytes));
  ipcMain.on('midia:pasta', (_e, caminho) => { if (EH_MIDIA.test(caminho) && fs.existsSync(caminho)) shell.showItemInFolder(path.resolve(caminho)); });
  ipcMain.handle('midia:escolher', async (_e, pasta) => {
    const r = await dialog.showOpenDialog(pegarJanela(), {
      title: 'Pôr no canvas', properties: ['openFile', 'multiSelections'], defaultPath: pasta || undefined,
      filters: [{ name: 'Vídeos, imagens e áudios', extensions: Object.keys(TIPOS) }],
    });
    return r.canceled ? [] : r.filePaths;
  });
}

module.exports = { iniciar, info };
