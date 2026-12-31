// Transforma as linhas da transcrição do Claude Code (.jsonl) nos itens do chat do canvas:
//   eu (o que o usuário disse, no terminal ou pelo Telegram), kat (o que a Katarina respondeu), passo (ferramenta
//   que ela usou), pergunta (AskUserQuestion), respondida (a pergunta de id tal já foi respondida) e marco.
// Também acha os vídeos, imagens e áudios citados por ela, para o canvas mostrar sozinho.
const fs = require('fs');
const path = require('path');

const EXT = 'mp4|webm|mov|m4v|png|jpe?g|webp|gif|mp3|wav|m4a|ogg';
const EH_MIDIA = new RegExp(`\\.(${EXT})$`, 'i');
const ABSOLUTO = new RegExp(`[A-Za-z]:[\\\\/][^\\n"'\`<>|*?]+?\\.(?:${EXT})(?![\\w])`, 'gi');
const RELATIVO = new RegExp(`[^\\s"'\`<>|*?():]+\\.(?:${EXT})(?![\\w])`, 'gi');

function existe(caminho) {
  try { return fs.statSync(caminho).isFile(); } catch { return false; }
}

function acharMidias(texto, cwd) {
  const achados = new Set();
  const resto = String(texto || '').replace(ABSOLUTO, (m) => { achados.add(path.normalize(m)); return ' '; });
  if (cwd) for (const m of resto.match(RELATIVO) || []) if (!/^https?:|^\/\//i.test(m)) achados.add(path.resolve(cwd, m));
  return [...achados].filter(existe);
}

const nomeDe = (p) => String(p || '').split(/[\\/]/).pop();
const curto = (s, n = 110) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

function descreverPasso(nome, e = {}) {
  switch (nome) {
    case 'Bash': case 'PowerShell': return curto(e.description || e.command);
    case 'Read': return `Leu ${nomeDe(e.file_path)}`;
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `Editou ${nomeDe(e.file_path || e.notebook_path)}`;
    case 'Write': return `Escreveu ${nomeDe(e.file_path)}`;
    case 'Grep': case 'Glob': return `Procurou ${curto(e.pattern, 60)}`;
    case 'WebSearch': return `Pesquisou ${curto(e.query, 80)}`;
    case 'Agent': case 'Task': return `Chamou um ajudante: ${curto(e.description, 80)}`;
    case 'Skill': return `Usou a skill ${e.skill || ''}`;
    default: return nome.startsWith('mcp__') ? nome.split('__').pop().replace(/_/g, ' ') : nome;
  }
}

const semColagem = (s) => s.replace(/<\/?pasted_content[^>]*>/g, '').trim();

function falaDoUsuario(texto) {
  const canal = texto.match(/<channel ([^>]*)>([\s\S]*?)<\/channel>/);
  if (canal) {
    const imagem = canal[1].match(/image_path="([^"]+)"/)?.[1];
    return { tipo: 'eu', texto: canal[2].trim(), via: 'telegram', midias: imagem && existe(imagem) ? [imagem] : [] };
  }
  const comando = texto.match(/<command-name>([^<]+)<\/command-name>/);
  if (comando) return { tipo: 'eu', texto: `${comando[1]} ${texto.match(/<command-args>([^<]*)/)?.[1] || ''}`.trim(), midias: [] };
  if (/^\[Request interrupted/.test(texto)) return { tipo: 'marco', texto: 'Você interrompeu' };
  // Avisos internos do Claude Code (tarefas em segundo plano, lembretes, saída de comandos).
  if (/^\s*<(task-notification|system-reminder|local-command|bash-|command-)/.test(texto) || /^Caveat:/.test(texto)) return null;
  const limpo = semColagem(texto);
  return limpo ? { tipo: 'eu', texto: limpo, midias: [] } : null;
}

const textoDe = (conteudo) => (typeof conteudo === 'string' ? conteudo
  : Array.isArray(conteudo) ? conteudo.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : '');

// Itens de uma linha já lida (objeto). Cada um tem um id estável, para o chat não repetir o que já mostrou.
function itensDaLinha(r, cwd) {
  if (!r || r.isSidechain) return [];
  const base = r.uuid || r.message?.id || '';
  const saida = [];
  const por = (item) => { if (item) saida.push({ id: `${base}:${saida.length}`, hora: r.timestamp || null, ...item }); };

  if (r.isCompactSummary) por({ tipo: 'marco', texto: 'Conversa resumida para continuar' });
  else if (r.type === 'attachment' && r.attachment?.type === 'queued_command') {
    // Mensagem que o usuário mandou enquanto ela trabalhava.
    por(falaDoUsuario(textoDe(r.attachment.prompt)));
  } else if (r.type === 'user') {
    const c = r.message?.content;
    if (Array.isArray(c)) for (const x of c) if (x.type === 'tool_result') por({ tipo: 'respondida', de: x.tool_use_id });
    const texto = textoDe(c);
    if (texto && (!r.isMeta || texto.includes('<channel '))) por(falaDoUsuario(texto));
  } else if (r.type === 'assistant' && Array.isArray(r.message?.content)) {
    for (const c of r.message.content) {
      if (c.type === 'text' && c.text?.trim()) por({ tipo: 'kat', texto: c.text.trim(), midias: acharMidias(c.text, cwd) });
      else if (c.type === 'tool_use' && /telegram.*__reply$/.test(c.name)) {
        const midias = (Array.isArray(c.input?.files) ? c.input.files : []).filter((f) => EH_MIDIA.test(f) && existe(f));
        por({ tipo: 'kat', texto: String(c.input?.text || ''), via: 'telegram', midias });
      } else if (c.type === 'tool_use' && c.name === 'AskUserQuestion') {
        por({ tipo: 'pergunta', ref: c.id, perguntas: (c.input?.questions || []).map((q) => ({ texto: q.question, opcoes: (q.options || []).map((o) => o.label) })) });
      } else if (c.type === 'tool_use') por({ tipo: 'passo', texto: descreverPasso(c.name, c.input) });
    }
  }
  // "respondida" só interessa às perguntas; o resto dos resultados de ferramenta não vira item.
  return saida;
}

// Só lê o fim do arquivo: as transcrições passam fácil de 50 MB.
const LIMITE = 40 * 1024 * 1024;

// Últimos itens da conversa (o fim do arquivo, até 40 MB). As "respondida" só ficam se a pergunta está na lista.
function lerConversa(arquivo, cwd, maximo = 400) {
  let fd;
  try {
    const tam = fs.statSync(arquivo).size;
    const inicio = Math.max(0, tam - LIMITE);
    fd = fs.openSync(arquivo, 'r');
    const buf = Buffer.alloc(tam - inicio);
    fs.readSync(fd, buf, 0, buf.length, inicio);
    const linhas = buf.toString('utf8').split('\n');
    if (inicio > 0) linhas.shift(); // primeira linha cortada ao meio
    const itens = [];
    for (const l of linhas) {
      if (l.startsWith('{"type":"api-') || !/"type":"(user|assistant|attachment)"/.test(l)) continue;
      let r;
      try { r = JSON.parse(l); } catch { continue; }
      itens.push(...itensDaLinha(r, cwd));
    }
    return filtrarRespondidas(itens).slice(-maximo);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function filtrarRespondidas(itens) {
  const perguntas = new Set(itens.filter((i) => i.tipo === 'pergunta').map((i) => i.ref));
  return itens.filter((i) => i.tipo !== 'respondida' || perguntas.has(i.de));
}

module.exports = { itensDaLinha, lerConversa, acharMidias, EH_MIDIA };
