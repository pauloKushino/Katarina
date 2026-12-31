// Progresso dos renders de vídeo. Cada render grava um JSON em Katarina/dados/renders (lib/progresso.mjs);
// aqui o canvas conta os quadros prontos, estima quanto falta e avisa a página quando algo muda.
const fs = require('fs');
const path = require('path');

const PARADO_DEPOIS = 3 * 60 * 1000; // sem quadro novo por tanto tempo: "parado"
const JANELA_RITMO = 3 * 60 * 1000; // o ritmo vem dos últimos minutos (quadros pesados mudam muito o tempo)
const SOME = { pronto: 60 * 1000, erro: 60 * 60 * 1000, parado: 2 * 60 * 60 * 1000 };
const MONTANDO_NO_MAXIMO = 10 * 60 * 1000; // script que não avisa o fim: depois disso vale como pronto

const memoria = new Map(); // arquivo -> { inicio, contados: Set, amostras: [[quando, feitos]], mudou }

// Quadros prontos: número no fim do nome, entre "de" e "ate", e com conteúdo (o Blender reserva quadros com arquivos vazios).
async function contarQuadros(d, m) {
  let nomes;
  try { nomes = await fs.promises.readdir(d.alvo); } catch { return 0; }
  const prontos = new Set();
  for (const nome of nomes) {
    const n = Number(nome.match(/(\d+)\.(?:png|jpe?g|webp|exr)$/i)?.[1] ?? NaN);
    if (!(n >= d.de && n <= d.ate)) continue;
    if (m.contados.has(nome)) prontos.add(nome);
    else {
      try { if ((await fs.promises.stat(path.join(d.alvo, nome))).size > 0) prontos.add(nome); } catch {}
    }
  }
  m.contados = prontos;
  return prontos.size;
}

async function estadoDe(arquivo, d, agora) {
  let m = memoria.get(arquivo);
  if (!m || m.inicio !== d.inicio) memoria.set(arquivo, m = { inicio: d.inicio, contados: new Set(), amostras: [], mudou: agora });
  const porPasta = Number.isInteger(d.de) && Number.isInteger(d.ate);
  const total = porPasta ? d.ate - d.de + 1 : Number(d.total) || 0;
  const feitos = Math.min(total, porPasta ? await contarQuadros(d, m) : Number(d.feitos) || 0);
  const ultima = m.amostras.at(-1);
  if (!ultima || ultima[1] !== feitos) {
    if (ultima && feitos < ultima[1]) m.amostras = []; // refazendo quadros: o ritmo antigo não vale
    m.amostras.push([agora, feitos]);
    m.mudou = agora;
  }
  while (m.amostras.length > 2 && agora - m.amostras[0][0] > JANELA_RITMO) m.amostras.shift();

  const parado = agora - m.mudou;
  let estado = 'renderizando';
  let desde = m.mudou;
  if (d.fim) { estado = d.erro ? 'erro' : 'pronto'; desde = d.fim; }
  else if (total && feitos >= total) { estado = parado > MONTANDO_NO_MAXIMO ? 'pronto' : 'montando'; if (estado === 'pronto') desde = m.mudou + MONTANDO_NO_MAXIMO; }
  else if (parado > PARADO_DEPOIS) estado = 'parado';

  const [t0, f0] = m.amostras[0];
  const [t1, f1] = m.amostras.at(-1);
  // Mede até o último quadro que chegou; o tempo desde então desconta do que falta.
  const falta = estado === 'renderizando' && f1 > f0 ? Math.max(0, ((total - f1) * (t1 - t0)) / (f1 - f0) - (agora - t1)) : null;
  return { id: path.basename(arquivo, '.json'), nome: String(d.nome || path.basename(d.alvo)).slice(0, 80), alvo: d.alvo, feitos, total, estado, desde, falta, erro: d.erro || null };
}

async function listar(pasta, agora = Date.now()) {
  let nomes;
  try { nomes = (await fs.promises.readdir(pasta)).filter((n) => /^[0-9a-f]+\.json$/.test(n)); } catch { return []; }
  const lista = [];
  for (const nome of nomes) {
    const arquivo = path.join(pasta, nome);
    let d;
    try { d = JSON.parse(await fs.promises.readFile(arquivo, 'utf8')); } catch { continue; }
    if (!d?.alvo) continue;
    const r = await estadoDe(arquivo, d, agora);
    if (SOME[r.estado] && agora - r.desde > SOME[r.estado]) { remover(pasta, r.id); continue; }
    lista.push({ ...r, inicio: d.inicio });
  }
  for (const a of memoria.keys()) if (!nomes.includes(path.basename(a))) memoria.delete(a);
  return lista.sort((a, b) => a.inicio - b.inicio);
}

// Só tira a barra: apaga o registro, nunca os quadros nem o vídeo.
function remover(pasta, id) {
  if (!/^[0-9a-f]+$/.test(String(id))) return;
  fs.rmSync(path.join(pasta, `${id}.json`), { force: true });
}

function vigiar(pasta, avisar) {
  let ocupado = false;
  let anterior = '[]';
  const olhar = async () => {
    if (ocupado) return;
    ocupado = true;
    try {
      const lista = await listar(pasta);
      const texto = JSON.stringify(lista);
      if (texto !== anterior) { anterior = texto; avisar(lista); }
    } catch (e) { console.log('renders:', e.message); } finally { ocupado = false; }
  };
  olhar();
  return setInterval(olhar, 1500);
}

module.exports = { listar, remover, vigiar };
