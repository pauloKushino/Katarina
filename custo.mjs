// Custo e tokens de todas as conversas do Claude Code no PC, por dia e por pasta. Roda num processo à parte
// (as transcrições passam de centenas de MB) e guarda no cache o que já leu: na próxima vez só lê o que cresceu.
// O custo é o preço de API equivalente (a assinatura não cobra por token), calculado como a status line faz.
// Uso: node custo.mjs <arquivo-de-cache>
// Saída: JSON { linhas: [{ dia, pasta, custo, entrada, saida, cacheLeitura, cacheEscrita, mensagens }], semPreco: [modelos] }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJETOS = process.env.KC_CUSTO_PROJETOS || path.join(os.homedir(), '.claude', 'projects');
const CACHE = process.argv[2];
const VERSAO = 1;

// US$ por milhão de tokens: [entrada, saída, leitura de cache]. Escrita de cache: 1,25× a entrada (5 min) ou 2× (1 h).
// Fast mode cobra o dobro. Fonte: tabela de modelos da skill claude-api (2026-10). Opus 5.5, Sonnet 5.5 e Haiku 5.5
// conferidos em 2026-12-14 com o total_cost_usd do próprio Claude Code (o Sonnet 5.5 lê cache a $0,10, não $0,20).
const PRECOS = {
  'claude-fable-5-1': [10, 50, 0.25],
  'claude-fable-5': [10, 50, 1],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-opus-5': [5, 25, 0.5],
  'claude-opus-4-8': [5, 25, 0.5],
  'claude-opus-4-7': [5, 25, 0.5],
  'claude-opus-4-6': [5, 25, 0.5],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-sonnet-5': [2, 10, 0.2],
  'claude-sonnet-4-6': [3, 15, 0.3],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-haiku-4-5': [1, 5, 0.1],
};

function custoDe(modelo, u) {
  const p = PRECOS[String(modelo).replace(/-\d{8}$/, '')];
  if (!p) return null;
  const escrita = u.cache_creation || {};
  const em1h = escrita.ephemeral_1h_input_tokens || 0;
  const em5m = escrita.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - em1h);
  const valor = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + (u.cache_read_input_tokens || 0) * p[2]
    + em5m * p[0] * 1.25 + em1h * p[0] * 2) / 1e6;
  return u.speed === 'fast' ? valor * 2 : valor;
}

const dois = (n) => String(n).padStart(2, '0');
const diaLocal = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
};

function lerCache() {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    if (c.versao === VERSAO) return { ...c, ids: new Set(c.ids) };
  } catch {}
  return { versao: VERSAO, arquivos: {}, ids: new Set(), totais: {}, semPreco: [] };
}

function transcricoes(dir) {
  const saida = [];
  let itens = [];
  try { itens = fs.readdirSync(dir, { withFileTypes: true }); } catch { return saida; }
  for (const i of itens) {
    const abs = path.join(dir, i.name);
    if (i.isDirectory()) saida.push(...transcricoes(abs));
    else if (i.name.endsWith('.jsonl')) saida.push(abs);
  }
  return saida;
}

// Lê só os bytes novos do arquivo, até a última quebra de linha (a linha pela metade fica para a próxima vez).
function bytesNovos(abs, desde, tamanho) {
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(tamanho - desde);
    fs.readSync(fd, buf, 0, buf.length, desde);
    const fim = buf.lastIndexOf(0x0a);
    return fim < 0 ? { texto: '', lidos: 0 } : { texto: buf.subarray(0, fim).toString('utf8'), lidos: fim + 1 };
  } finally {
    fs.closeSync(fd);
  }
}

let cache = lerCache();
let arquivos = transcricoes(PROJETOS);
// Arquivo que encolheu foi reescrito: o que foi somado dele não dá para separar, então recomeça do zero.
if (arquivos.some((a) => cache.arquivos[a] && fs.statSync(a).size < cache.arquivos[a])) {
  cache = { versao: VERSAO, arquivos: {}, ids: new Set(), totais: {}, semPreco: [] };
  arquivos = transcricoes(PROJETOS);
}
const semPreco = new Set(cache.semPreco);

for (const abs of arquivos) {
  let tamanho;
  try { tamanho = fs.statSync(abs).size; } catch { continue; }
  const desde = cache.arquivos[abs] || 0;
  if (tamanho <= desde) continue;
  const { texto, lidos } = bytesNovos(abs, desde, tamanho);
  cache.arquivos[abs] = desde + lidos;
  for (const linha of texto.split('\n')) {
    if (!linha.includes('"usage"')) continue;
    let r;
    try { r = JSON.parse(linha); } catch { continue; }
    const m = r.message;
    if (r.type !== 'assistant' || !m?.usage || !m.id || m.model === '<synthetic>') continue;
    // Uma resposta vira várias linhas (uma por bloco), todas com o mesmo uso: conta uma vez só.
    if (cache.ids.has(m.id)) continue;
    cache.ids.add(m.id);
    const dia = diaLocal(r.timestamp);
    if (!dia) continue;
    const chave = `${dia}|${r.cwd || ''}`;
    const t = (cache.totais[chave] ||= { custo: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0, mensagens: 0 });
    const u = m.usage;
    const custo = custoDe(m.model, u);
    if (custo == null) semPreco.add(m.model);
    t.custo += custo || 0;
    t.entrada += u.input_tokens || 0;
    t.saida += u.output_tokens || 0;
    t.cacheLeitura += u.cache_read_input_tokens || 0;
    t.cacheEscrita += u.cache_creation_input_tokens || 0;
    t.mensagens += 1;
  }
}

cache.semPreco = [...semPreco];
try {
  fs.writeFileSync(CACHE, JSON.stringify({ ...cache, ids: [...cache.ids] }));
} catch {}

const linhas = Object.entries(cache.totais).map(([chave, t]) => {
  const [dia, pasta] = [chave.slice(0, 10), chave.slice(11)];
  return { dia, pasta, ...t };
});
process.stdout.write(JSON.stringify({ linhas, semPreco: cache.semPreco }));
