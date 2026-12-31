// Um pedido de permissão pode se resolver sem o usuário digitar (a trava do Claude Code nega, ele expira). Só há duas
// provas disso, e qualquer outra coisa (outra ferramenta ou subagente que terminou, idle_prompt) não conta:
//   1. toda ferramenta que esperava resultado quando o pedido apareceu já recebeu o dela;
//   2. o menu foi visto na tela e sumiu, em duas leituras seguidas.
// Com ferramentas em paralelo não dá para saber qual delas pediu: por isso a prova 1 exige todas.

// Anota na sessão as ferramentas chamadas que ainda não têm resultado (conversa principal e subagentes).
function anotar(t, r) {
  t.pendentes ||= new Set();
  const conteudo = r?.message?.content;
  if (!Array.isArray(conteudo)) return;
  for (const c of conteudo) {
    if (r.type === 'assistant' && c.type === 'tool_use') t.pendentes.add(c.id);
    else if (r.type === 'user' && c.type === 'tool_result') t.pendentes.delete(c.tool_use_id);
  }
}

// Pedido novo (ou mais um com outro ainda aberto): recomeça a observação com o que está pendente agora.
const abrir = (t) => { t.permissao = { suspeitas: [...(t.pendentes || [])], menuVisto: false, faltas: 0 }; };

const respondida = (t) => Boolean(t.permissao?.suspeitas.length) && t.permissao.suspeitas.every((id) => !t.pendentes.has(id));

// menu: true, false ou null (não deu para ler a tela).
function olharMenu(t, menu) {
  const p = t.permissao;
  if (!p || menu === null) return false;
  if (menu) { p.menuVisto = true; p.faltas = 0; } else if (p.menuVisto) p.faltas++;
  return p.menuVisto && p.faltas >= 2;
}

module.exports = { anotar, abrir, respondida, olharMenu };
