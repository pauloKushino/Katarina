// Os agentes de ~/.claude/agents, por área, para o mapa do canvas. Quem está trabalhando vem do main.js, que
// acompanha as sessões; aqui só se lê quem existe.
const fs = require('fs');
const path = require('path');

// A área pode vir do próprio agente ("area:" no frontmatter); sem isso, desta lista; e, se for novo, "Geral".
const AREAS = {
  Roteiro: ['arquiteto-historia', 'psicologo-personagens', 'quebrador-cenas', 'roteirista-animacao', 'espectador-frio', 'medico-roteiro'],
  Animação: ['diretor-cena', 'diretor-movimento', 'animador-2d', 'model-sheet', 'desenhista-som', 'compositor', 'diretor-de-arte'],
  Marketing: ['copywriter', 'designer-carrossel', 'roteirista', 'gestor-trafego'],
  Engajamento: ['analista-plataforma', 'olheiro-nicho', 'analista-retencao', 'estrategista-viral', 'cientista-dados'],
  Geral: ['pesquisador', 'revisor', 'organizador'],
};
const NOME = /^[a-z0-9][a-z0-9_-]*$/i; // vira parte do comando do claude: nada além disto

function lerAgente(arquivo) {
  const cabeca = fs.readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/)?.[1] || '';
  const campo = (nome) => {
    const v = cabeca.match(new RegExp(`^${nome}:[ \\t]*(.+)$`, 'm'))?.[1].trim() || '';
    return /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : /^".*"$/.test(v) ? v.slice(1, -1) : v;
  };
  const nome = campo('name') || path.basename(arquivo, '.md');
  if (!NOME.test(nome)) return null;
  const area = campo('area') || Object.keys(AREAS).find((a) => AREAS[a].includes(nome)) || 'Geral';
  return { nome, area, descricao: campo('description'), modelo: campo('model') };
}

function listar(pasta) {
  let nomes = [];
  try { nomes = fs.readdirSync(pasta).filter((n) => n.endsWith('.md')); } catch { return []; }
  const lista = nomes.map((n) => { try { return lerAgente(path.join(pasta, n)); } catch { return null; } }).filter(Boolean);
  const areas = [...Object.keys(AREAS), ...new Set(lista.map((a) => a.area).filter((a) => !AREAS[a]))];
  const ordem = (a) => { const i = AREAS[a.area]?.indexOf(a.nome) ?? -1; return i < 0 ? 99 : i; }; // na ordem em que trabalham
  return areas.map((area) => ({ area, agentes: lista.filter((a) => a.area === area).sort((a, b) => ordem(a) - ordem(b) || a.nome.localeCompare(b.nome)) })).filter((g) => g.agentes.length);
}

module.exports = { listar, existe: (pasta, nome) => NOME.test(nome || '') && listar(pasta).some((g) => g.agentes.some((a) => a.nome === nome)) };
