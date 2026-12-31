// Katarina Canvas: barra lateral (projetos e tarefas do vault) + um espaço de trabalho por projeto.
// O vault é a fonte da verdade: a barra só lê e mostra (e conclui tarefas pela mesma regra da Katarina).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/chakra-petch/500.css';
import '@fontsource/chakra-petch/600.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-stone/theme.css';
import { Theme } from '@astryxdesign/core/theme';
import { stoneTheme } from '@astryxdesign/theme-stone/built';
import { api, LARGURA_TERM, ALTURA_TERM, formatarCusto, ModoContexto } from './blocos.jsx';
import { Espaco, TIPO_ARRASTO_TAREFA } from './espaco.jsx';
import { Olho } from './olho.jsx';
import { Renders } from './renders.jsx';
import { blocosAbertos, pedirAoEspaco, PRIORIDADE } from './base.js';
import { Icone } from './icones.jsx';
import { Falar } from './falar.jsx';
import { BotaoAgentes, MapaAgentes } from './agentes.jsx';

const GERAL = { id: 'geral', nome: 'Geral', pasta: null, nota: null, tag: null };

const GRUPOS = [
  ['atrasadas', 'Atrasadas'],
  ['hoje', 'Hoje'],
  ['semana', 'Próximos 7 dias'],
  ['depois', 'Depois'],
  ['semData', 'Sem data'],
];

function haQuanto(ms) {
  if (!ms) return '';
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  return `há ${Math.round(h / 24)} d`;
}

// Layout antigo (antes dos espaços) ficava no localStorage: vira o espaço "Geral".
function layoutAntigo() {
  try {
    const l = JSON.parse(localStorage.getItem('kc:layout'));
    if (!l?.terminais?.length) return null;
    const nos = l.terminais.map((t, i) => ({ id: `t-antigo-${i}`, type: 'terminal', x: t.x, y: t.y, width: t.width || LARGURA_TERM, height: t.height || ALTURA_TERM, titulo: t.titulo, cwd: t.cwd }));
    if (l.navegador) nos.push({ id: 'navegador', type: 'navegador', ...l.navegador });
    return { nos, arestas: [], visao: l.visao };
  } catch {
    return null;
  }
}

// O projeto de uma tarefa: tag dele no texto, ou a tarefa está numa das notas do projeto.
function daTarefaDoProjeto(t, info) {
  if (!info?.nota) return true;
  return (info.tag && new RegExp(`#${info.tag}(?![\\w-])`, 'i').test(t.texto)) || (info.notas || [info.nota]).includes(t.caminho);
}

function ItemTarefa({ t, aoConcluir }) {
  return (
    <div
      className="item-tarefa"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TIPO_ARRASTO_TAREFA, JSON.stringify(t));
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title="Arraste para o canvas para abrir uma sessão da Katarina com esta tarefa"
    >
      <input type="checkbox" onChange={() => aoConcluir(t)} title="Marcar como feita no vault" />
      <div>
        <div className="texto">{t.texto}</div>
        <div className="meta">{[t.vence && dataCurta(t.vence), PRIORIDADE[t.prioridade], t.caminho.replace(/\.md$/, '')].filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  );
}

// ---------- Projeto novo ----------
// Cria a nota principal em Projetos/ (nome, pasta do código e tag das tarefas) e abre o espaço dele.

function NovoProjeto({ aoFechar, aoCriar }) {
  const [nome, setNome] = useState('');
  const [pasta, setPasta] = useState('');
  const [tag, setTag] = useState('');
  const [erro, setErro] = useState(null);
  const [criando, setCriando] = useState(false);
  const tagPadrao = semAcentoMin(nome).replace(/[^a-z0-9]/g, '');

  const escolherPasta = async () => {
    const p = await api.projetoEscolherPasta();
    if (!p) return;
    setPasta(p);
    if (!nome.trim()) setNome(p.split(/[\\/]/).pop());
  };
  const criar = async () => {
    setCriando(true);
    const r = await aoCriar({ nome, pasta, tag });
    setCriando(false);
    if (r?.erro) setErro(r.erro);
  };

  return (
    <div className="fundo-paleta" onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <form
        className="paleta formulario"
        onSubmit={(e) => { e.preventDefault(); criar(); }}
        onKeyDown={(e) => { if (e.key === 'Escape') aoFechar(); }}
      >
        <div className="titulo-formulario">Novo projeto</div>
        <label>
          <span>Nome</span>
          <input name="nome" autoFocus value={nome} onChange={(e) => { setNome(e.target.value); setErro(null); }} placeholder="Ex.: Site da padaria" />
        </label>
        <label>
          <span>Pasta do código <small>(opcional)</small></span>
          <div className="linha-pasta">
            <input name="pasta" value={pasta} onChange={(e) => { setPasta(e.target.value); setErro(null); }} placeholder="C:\caminho\do\projeto" />
            <button type="button" className="secundario" onClick={escolherPasta}>Escolher…</button>
          </div>
        </label>
        <label>
          <span>Tag das tarefas <small>(opcional)</small></span>
          <input name="tag" value={tag} onChange={(e) => setTag(e.target.value)} placeholder={tagPadrao ? `#${tagPadrao}` : '#tag'} />
        </label>
        {erro && <p className="erro-formulario">{erro}</p>}
        <div className="botoes-formulario">
          <span className="dica-formulario">A nota vai para Projetos/ no vault.</span>
          <button type="button" className="secundario" onClick={aoFechar}>Cancelar</button>
          <button type="submit" className="primario" disabled={criando || !nome.trim()}>{criando ? 'Criando…' : 'Criar projeto'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- Busca (Ctrl+K) ----------
// Projetos e tarefas (na hora) + notas do vault e conversas antigas (busca no índice da Katarina, com uma pausa
// curta depois da digitação). Setas escolhem, Enter abre, Esc fecha.

const semAcentoMin = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function Paleta({ projetos, aoFechar, aoEscolher }) {
  const [consulta, setConsulta] = useState('');
  const [remotos, setRemotos] = useState({ notas: [], sessoes: [] });
  const [buscando, setBuscando] = useState(false);
  const [tarefas, setTarefas] = useState([]);
  const [sel, setSel] = useState(0);

  useEffect(() => { api.tarefasListar().then((g) => setTarefas(Object.values(g).flat())).catch(() => {}); }, []);
  useEffect(() => {
    if (consulta.trim().length < 2) { setRemotos({ notas: [], sessoes: [] }); return undefined; }
    setBuscando(true);
    let vivo = true;
    const espera = setTimeout(() => api.buscar(consulta).then((r) => { if (vivo) { setRemotos(r); setBuscando(false); } }), 350);
    return () => { vivo = false; clearTimeout(espera); };
  }, [consulta]);

  const q = semAcentoMin(consulta.trim());
  const vistas = new Set();
  const itens = [
    ...[GERAL, ...projetos].filter((p) => !q || semAcentoMin(p.nome).includes(q)).slice(0, 6)
      .map((p) => ({ tipo: 'projeto', titulo: p.nome, sub: 'abrir o projeto', p })),
    ...(q ? [...blocosAbertos].flatMap(([espaco, g]) => g.blocos.filter((b) => semAcentoMin(`${b.titulo} ${b.sub || ''}`).includes(q)).map((b) => ({ tipo: 'bloco', titulo: b.titulo, sub: `aberto em ${g.nome} · ${b.tipo}${b.estado ? ` · ${b.estado}` : ''}`, espaco, no: b.id }))).slice(0, 6) : []),
    ...(q ? tarefas.filter((t) => semAcentoMin(t.texto).includes(q)).slice(0, 5) : [])
      .map((t) => ({ tipo: 'tarefa', titulo: t.texto, sub: `tarefa · abre uma sessão com ela · ${t.caminho.replace(/\.md$/, '')}`, t })),
    ...remotos.notas.map((x) => ({ tipo: 'nota', titulo: x.caminho.replace(/\.md$/, ''), sub: `nota · ${x.trecho}`, x })),
    ...remotos.sessoes.filter((s) => !vistas.has(s.id) && vistas.add(s.id))
      .map((s) => ({ tipo: 'sessao', titulo: s.titulo || '(conversa sem título)', sub: `conversa de ${String(s.inicio).slice(0, 10)} · retomar · ${s.trecho.replace(/[«»]/g, '')}`, s })),
  ];
  const escolhido = Math.min(sel, Math.max(0, itens.length - 1));

  return (
    <div className="fundo-paleta" onMouseDown={aoFechar}>
      <div className="paleta" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={consulta}
          placeholder="Buscar projeto, tarefa, nota ou conversa antiga…"
          onChange={(e) => { setConsulta(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') aoFechar();
            else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, itens.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === 'Enter' && itens[escolhido]) aoEscolher(itens[escolhido]);
          }}
        />
        <div className="itens-paleta">
          {itens.map((it, i) => (
            <button key={`${it.tipo}:${i}:${it.titulo}`} className={`item-paleta ${i === escolhido ? 'escolhido' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => aoEscolher(it)}>
              <span className={`tipo-paleta ${it.tipo}`}>{{ projeto: 'projeto', bloco: 'bloco', tarefa: 'tarefa', nota: 'nota', sessao: 'conversa' }[it.tipo]}</span>
              <span className="titulo-paleta">{it.titulo}</span>
              <small>{it.sub}</small>
            </button>
          ))}
          {buscando && <p className="dica">buscando nas notas e conversas…</p>}
          {!buscando && q.length >= 2 && itens.length === 0 && <p className="dica">nada encontrado</p>}
        </div>
        <div className="rodape-paleta">↑↓ escolher · Enter abrir · Esc fechar · Ctrl+1…9 projetos · Ctrl+Shift+N nova sessão · Ctrl+Shift+E o que espera você · Ctrl+Shift+B blocos · Ctrl+Shift+L lado a lado · Ctrl+Shift+F falar · Ctrl+Shift+A agentes</div>
      </div>
    </div>
  );
}

// ---------- Histórico do projeto ----------
// As últimas conversas do projeto aberto (notas de Sessões/, com o resumo). Clicar abre a nota no canvas;
// "Retomar" abre um terminal que continua a conversa (--resume).

function dataCurta(data, inicio) {
  const [, m, d] = String(data).split('-');
  return d ? `${d}/${m}${inicio ? ` ${inicio}` : ''}` : '';
}

function PainelHistorico({ info, aoAcao }) {
  const [sessoes, setSessoes] = useState(null);
  const carregar = () => api.historicoListar(info.id).then(setSessoes).catch(() => setSessoes([]));
  useEffect(() => {
    setSessoes(null);
    carregar();
    return api.aoVaultMudou((mudados) => { if (mudados.some((m) => /^Sessões[\\/]/.test(m))) carregar(); });
  }, [info.id]);

  if (!sessoes) return <p className="dica">carregando…</p>;
  if (!sessoes.length) return <p className="dica">Nenhuma conversa registrada{info.id === 'geral' ? '' : ` de ${info.nome}`} ainda. As sessões entram aqui quando terminam.</p>;
  return (
    <>
      <p className="dica">{info.id === 'geral' ? 'Todas as conversas' : `Conversas de ${info.nome}`}, da mais recente. Clique para ver o resumo.</p>
      {sessoes.map((s) => (
        <div key={s.caminho} className="item-historico">
          <button className="abrir-historico" onClick={() => aoAcao('nota', { caminho: s.caminho })} title="Abrir a nota da sessão no canvas">
            <span className="titulo-historico">{s.titulo}</span>
            <span className="meta">{dataCurta(s.data, s.inicio)}</span>
            {s.resumo && <span className="resumo-historico">{s.resumo}</span>}
          </button>
          {s.sessionId && (
            <button
              className="retomar-historico"
              title="Abrir um terminal que continua esta conversa"
              onClick={() => aoAcao('retomar', { sessionId: s.sessionId, pasta: s.diretorio, titulo: s.titulo.slice(0, 40) })}
            ><Icone nome="recarregar" tamanho={12} /> Retomar</button>
          )}
        </div>
      ))}
    </>
  );
}

// ---------- Custo ----------
// Preço de API equivalente das conversas do Claude Code no PC (todas as pastas), por dia e por projeto.

const PERIODOS = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias']];
const tokensDe = (t) => t.entrada + t.saida + t.cacheLeitura + t.cacheEscrita;
const milhoes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} bi` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} mi` : n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n));
const dinheiro = (v) => `$${v.toFixed(2)}`;

function diasAte(n) {
  const dias = [];
  const d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    dias.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`);
  }
  return dias;
}

function somar(linhas) {
  return linhas.reduce((t, l) => ({
    custo: t.custo + l.custo, entrada: t.entrada + l.entrada, saida: t.saida + l.saida,
    cacheLeitura: t.cacheLeitura + l.cacheLeitura, cacheEscrita: t.cacheEscrita + l.cacheEscrita,
  }), { custo: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0 });
}

const detalheTokens = (t) => `${milhoes(tokensDe(t))} tokens: ${milhoes(t.entrada)} de entrada, ${milhoes(t.saida)} de saída, ${milhoes(t.cacheLeitura)} lidos do cache, ${milhoes(t.cacheEscrita)} gravados no cache`;

function PainelCusto({ projetos, aoAbrir }) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [periodo, setPeriodo] = useState(() => {
    try { return Number(localStorage.getItem('kc:custo-periodo')) || 30; } catch { return 30; }
  });
  const carregar = () => {
    setCarregando(true);
    api.custoResumo().then((r) => { setDados(r); setCarregando(false); });
  };
  useEffect(carregar, []);
  const escolherPeriodo = (n) => {
    setPeriodo(n);
    try { localStorage.setItem('kc:custo-periodo', String(n)); } catch {}
  };

  if (!dados) return <p className="dica">{carregando ? 'somando as conversas… (a primeira vez lê todas as transcrições e leva alguns segundos)' : ''}</p>;
  if (dados.erro) return <><p className="erro">Não deu para calcular: {dados.erro}</p><button className="botao-novo-projeto" onClick={carregar}>Tentar de novo</button></>;

  const dias = diasAte(periodo);
  const noPeriodo = dados.linhas.filter((l) => l.dia >= dias[0]);
  const total = somar(noPeriodo);
  const hoje = somar(noPeriodo.filter((l) => l.dia === dias[dias.length - 1]));
  const porDia = dias.map((dia) => ({ dia, ...somar(noPeriodo.filter((l) => l.dia === dia)) }));
  const maiorDia = Math.max(...porDia.map((d) => d.custo), 0.01);
  const grupos = new Map();
  for (const l of noPeriodo) {
    const chave = l.idProjeto || `pasta:${l.projeto}`;
    if (!grupos.has(chave)) grupos.set(chave, { chave, nome: l.projeto, id: l.idProjeto, linhas: [] });
    grupos.get(chave).linhas.push(l);
  }
  const porProjeto = [...grupos.values()].map((g) => ({ ...g, ...somar(g.linhas) })).filter((g) => g.custo >= 0.005).sort((a, b) => b.custo - a.custo);
  const maiorProjeto = porProjeto[0]?.custo || 1;

  return (
    <div className="painel-custo">
      <div className="periodos" role="group" aria-label="Período">
        {PERIODOS.map(([n, rotulo]) => (
          <button key={n} className={n === periodo ? 'ativo' : ''} aria-pressed={n === periodo} onClick={() => escolherPeriodo(n)}>{rotulo}</button>
        ))}
        <button className="atualizar-custo" onClick={carregar} disabled={carregando} title="Somar de novo (lê só o que mudou)"><Icone nome="recarregar" tamanho={12} /></button>
      </div>
      <div className="totais-custo">
        <div title={detalheTokens(total)}>
          <span className="valor-custo">{dinheiro(total.custo)}</span>
          <span className="meta">{milhoes(tokensDe(total))} tokens em {periodo} dias</span>
        </div>
        <div title={detalheTokens(hoje)}>
          <span className="valor-custo pequeno">{dinheiro(hoje.custo)}</span>
          <span className="meta">hoje</span>
        </div>
      </div>

      <div className="titulo-grupo">Por dia</div>
      <div className="barras-dia" role="img" aria-label={`Custo por dia nos últimos ${periodo} dias`}>
        {porDia.map((d) => (
          <div key={d.dia} className="coluna-dia" title={`${dataCurta(d.dia)}: ${dinheiro(d.custo)}\n${detalheTokens(d)}`}>
            {d.custo > 0 && <div className="barra-dia" style={{ height: `${Math.max(2, (100 * d.custo) / maiorDia)}%` }} />}
          </div>
        ))}
      </div>
      <div className="eixo-dias"><span>{dataCurta(dias[0])}</span><span>maior dia: {dinheiro(Math.max(...porDia.map((d) => d.custo)))}</span><span>hoje</span></div>

      <div className="titulo-grupo">Por projeto</div>
      {porProjeto.length === 0 && <p className="dica">Nenhum uso neste período.</p>}
      {porProjeto.map((g) => {
        const p = g.id && projetos.find((x) => x.id === g.id);
        return (
          <button
            key={g.chave}
            className="linha-custo-projeto"
            disabled={!p}
            onClick={() => p && aoAbrir(p)}
            title={`${g.nome}: ${dinheiro(g.custo)}\n${detalheTokens(g)}${p ? '\nClique para abrir o projeto' : '\nPasta sem projeto no vault'}`}
          >
            <span className="nome">{g.nome}</span>
            <span className="valor">{dinheiro(g.custo)}</span>
            <span className="trilho"><span style={{ width: `${(100 * g.custo) / maiorProjeto}%` }} /></span>
          </button>
        );
      })}
      <p className="dica">
        Preço de API equivalente, o mesmo cálculo do custo das sessões (Opus 5.5: $4 entrada, $20 saída por milhão de tokens).
        Na assinatura não há cobrança por token: serve para comparar dias e projetos.
        {dados.semPreco?.length > 0 && ` Sem preço cadastrado (contam só os tokens): ${dados.semPreco.join(', ')}.`}
      </p>
    </div>
  );
}

function BarraLateral({ projetos, ocultos, ativo, abertos, infoAtivo, esperandoPorEspaco, totalEsperando, custoPorEspaco, servicos, aoAbrir, aoFechar, aoBuscar, aoNovo, aoRemover, aoRestaurar, aoAcao, estado, mapa, aoMapa }) {
  const [aba, setAba] = useState('projetos');
  const [tarefas, setTarefas] = useState(null);
  const [soDoProjeto, setSoDoProjeto] = useState(true);
  const [erro, setErro] = useState(null);

  const carregarTarefas = () => api.tarefasListar().then(setTarefas).catch((e) => setErro(e.message));
  useEffect(() => {
    carregarTarefas();
    return api.aoVaultMudou(carregarTarefas);
  }, []);

  const concluir = async (t) => {
    const r = await api.tarefaConcluir(t.caminho, t.numero, t.texto);
    setErro(r.erro || null);
    carregarTarefas();
  };

  // Menu (⋯) de cada projeto: fecha ao clicar fora ou com Esc.
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    if (!menu) return undefined;
    document.querySelector('.opcoes-projeto')?.scrollIntoView({ block: 'nearest' }); // projeto no fim da lista
    const fora = (e) => { if (!e.target.closest('.caixa-menu-projeto')) setMenu(null); };
    const esc = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [menu]);
  const opcao = (fazer) => () => { setMenu(null); fazer(); };

  const filtrar = (lista) => (soDoProjeto && infoAtivo?.nota ? lista.filter((t) => daTarefaDoProjeto(t, infoAtivo)) : lista);
  const itemProjeto = (p) => (
    <div key={p.id} className="linha-projeto">
    <button className={`item-projeto ${p.id === ativo ? 'ativo' : ''} ${abertos.includes(p.id) ? 'aberto' : ''}`} title={p.pastaExiste === false ? `Pasta não encontrada: ${p.pasta}` : p.pasta || (p.id === 'geral' ? 'Pasta da Katarina' : 'Projeto só com nota, sem pasta')} onClick={() => aoAbrir(p)}>
      <span className="nome">{p.nome}</span>
      {custoPorEspaco[p.id] > 0 && <span className="custo-projeto" title="custo das sessões abertas neste projeto">{formatarCusto(custoPorEspaco[p.id])}</span>}
      {esperandoPorEspaco[p.id] > 0 && <span className="selo-espera" title="conversas e vídeos esperando você">{esperandoPorEspaco[p.id]}</span>}
      {p.servico && servicos[p.id] && <span className={`bolinha-servico ${servicos[p.id].replace(' ', '-')}`} title={`${p.servico}: ${servicos[p.id]}`} />}
      <span className={`meta ${p.pastaExiste === false ? 'erro' : ''}`}>
        {p.pastaExiste === false ? 'pasta sumiu' : p.pasta ? haQuanto(p.ultimaSessao).replace('há ', '') : ''}
      </span>
    </button>
    {p.id !== 'geral' && (
      <div className="caixa-menu-projeto">
        <button
          className={`menu-projeto ${menu === p.id ? 'aberto' : ''}`}
          title="Opções do projeto"
          aria-haspopup="menu"
          aria-expanded={menu === p.id}
          onClick={() => setMenu(menu === p.id ? null : p.id)}
        ><Icone nome="opcoes" /></button>
        {menu === p.id && (
          <div className="opcoes-projeto" role="menu">
            {abertos.includes(p.id) && (
              <button role="menuitem" onClick={opcao(() => aoFechar(p))}>
                Fechar projeto<small>as sessões param e voltam ao reabrir</small>
              </button>
            )}
            {p.nota && (
              <button role="menuitem" onClick={opcao(() => api.notaNoObsidian(p.nota))}>
                Abrir nota no Obsidian<small>{p.nota.replace(/\.md$/, '')}</small>
              </button>
            )}
            <div className="separador-menu" />
            <button role="menuitem" className="perigo" onClick={opcao(() => aoRemover(p))}>
              Remover do canvas<small>a nota fica no vault; volta por Removidos</small>
            </button>
          </div>
        )}
      </div>
    )}
    </div>
  );

  return (
    <aside className="lateral">
      <div className="topo-lateral">
        <Olho estado={estado} tamanho={34} />
        <span className="marca">Katarina</span>
        {totalEsperando > 0 && <span className="selo-espera grande" title="Conversas e vídeos esperando você (Ctrl+Shift+E vai até eles)">{totalEsperando} esperando</span>}
      </div>
      <button className="botao-busca" onClick={aoBuscar}><Icone nome="busca" /> Buscar <kbd>Ctrl K</kbd></button>
      <BotaoAgentes aberto={mapa} aoClicar={aoMapa} />
      <div className="abas-lateral">
        <button className={aba === 'projetos' ? 'ativa' : ''} onClick={() => setAba('projetos')}>Projetos</button>
        <button className={aba === 'tarefas' ? 'ativa' : ''} onClick={() => setAba('tarefas')}>Tarefas</button>
        <button className={aba === 'historico' ? 'ativa' : ''} onClick={() => setAba('historico')}>Histórico</button>
        <button className={aba === 'custo' ? 'ativa' : ''} onClick={() => setAba('custo')}>Custo</button>
      </div>
      <div className="conteudo-lateral">
        {aba === 'projetos' && (
          <>
            {itemProjeto(GERAL)}
            {projetos.map(itemProjeto)}
            <button className="botao-novo-projeto" onClick={aoNovo}><Icone nome="mais" /> Novo projeto</button>
            {ocultos.length > 0 && (
              <details className="removidos">
                <summary>Removidos do canvas ({ocultos.length})</summary>
                {ocultos.map((p) => (
                  <div key={p.id} className="item-removido">
                    <span>{p.nome}</span>
                    <button onClick={() => aoRestaurar(p)}>Restaurar</button>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
        {aba === 'tarefas' && (
          <>
            {infoAtivo?.nota && (
              <label className="filtro">
                <input type="checkbox" checked={soDoProjeto} onChange={(e) => setSoDoProjeto(e.target.checked)} />
                só de {infoAtivo.nome}{infoAtivo.tag ? ` (#${infoAtivo.tag})` : ''}
              </label>
            )}
            {erro && <p className="erro">{erro}</p>}
            {!tarefas && <p className="dica">carregando…</p>}
            {tarefas && GRUPOS.map(([chave, titulo]) => {
              const lista = filtrar(tarefas[chave] || []);
              if (!lista.length) return null;
              return (
                <div key={chave} className={`grupo-tarefas ${chave}`}>
                  <div className="titulo-grupo">{titulo} <span>{lista.length}</span></div>
                  {lista.map((t) => <ItemTarefa key={`${t.caminho}:${t.numero}`} t={t} aoConcluir={concluir} />)}
                </div>
              );
            })}
            {tarefas && GRUPOS.every(([c]) => !filtrar(tarefas[c] || []).length) && <p className="dica">Nenhuma tarefa aberta{soDoProjeto && infoAtivo?.nota ? ' deste projeto' : ''}.</p>}
          </>
        )}
        {aba === 'historico' && infoAtivo && <PainelHistorico info={infoAtivo} aoAcao={aoAcao} />}
        {aba === 'custo' && <PainelCusto projetos={projetos} aoAbrir={aoAbrir} />}
      </div>
      <Renders projetos={projetos} aoAbrir={aoAbrir} />
    </aside>
  );
}

function App() {
  const [salvos, setSalvos] = useState(null); // espacos.json: { ativo, espacos: { id: { nome, pasta, nota, tag, nos, arestas, visao } } }
  const [projetos, setProjetos] = useState([]);
  const [ativo, setAtivo] = useState(null);
  const [abertos, setAbertos] = useState([]); // espaços montados (as sessões deles seguem rodando)
  const [avisos, setAvisos] = useState({}); // id do terminal -> tipo do aviso
  const [custos, setCustos] = useState({}); // id do terminal -> custo da sessão (US$)
  const [terminais, setTerminais] = useState({}); // id do espaço -> ids dos terminais
  const [servicos, setServicos] = useState({}); // id do espaço -> estado do serviço do projeto (último visto)
  const carregarProjetos = () => api.projetosListar().then(setProjetos).catch(() => {});
  const [espera, setEspera] = useState({}); // id do espaço -> { midias: ids sem OK, trabalhando: sessões ocupadas }

  useEffect(() => {
    api.espacosLer().then((e) => {
      if (!e.espacos.geral) {
        const antigo = layoutAntigo();
        if (antigo) e.espacos.geral = { ...GERAL, ...antigo };
      }
      setSalvos(e);
      setAtivo(e.ativo || 'geral');
      setAbertos([e.ativo || 'geral']);
    });
    carregarProjetos();
    const intervalo = setInterval(carregarProjetos, 60000); // a ordem depende das sessões mais recentes
    const desligar = [
      api.aoVaultMudou(carregarProjetos),
      api.aoAvisoSessao((id, aviso) => setAvisos((a) => ({ ...a, [id]: aviso?.tipo || null }))),
      api.aoUsoSessao((id, uso) => setCustos((c) => ({ ...c, [id]: uso?.custo || 0 }))),
      api.aoEstadoServico((espaco, s) => setServicos((v) => ({ ...v, [espaco]: s?.estado }))),
    ];
    return () => { clearInterval(intervalo); desligar.forEach((f) => f()); };
  }, []);

  const [novoProjeto, setNovoProjeto] = useState(false);
  const visiveis = projetos.filter((p) => !p.oculto);
  const ocultos = projetos.filter((p) => p.oculto);
  const todos = useMemo(() => [GERAL, ...projetos.filter((p) => !p.oculto)], [projetos]);

  const infoDe = (id) => {
    if (id === 'geral') return GERAL;
    const p = projetos.find((x) => x.id === id);
    const s = salvos?.espacos[id];
    return p ? { id, nome: p.nome, pasta: p.pasta, nota: p.nota, notas: p.notas, tag: p.tag, servico: p.servico }
      : s ? { id, nome: s.nome, pasta: s.pasta, nota: s.nota, notas: s.notas, tag: s.tag, servico: s.servico } : null;
  };

  const abrir = async (p) => {
    setMapa(false);
    if (p.id === ativo) return;
    // Espaço que não está montado (nunca aberto nesta vez, ou fechado pelo ×): lê o layout mais recente.
    if (!abertos.includes(p.id)) setSalvos(await api.espacosLer());
    setAbertos((a) => (a.includes(p.id) ? a : [...a, p.id]));
    setAtivo(p.id);
    api.espacoAtivar(p.id);
  };

  // Fechar projeto: desmonta o espaço (os terminais dele fecham) e o canvas fecha o Chrome dele.
  // O layout fica salvo: reabrir retoma as conversas (--resume) e as abas.
  const fechar = (p) => {
    const ids = terminais[p.id] || [];
    if (ids.length && !window.confirm(`Fechar ${p.nome}? As ${ids.length} sessões dele param agora e voltam com a conversa quando você abrir o projeto de novo.`)) return;
    desmontar(p);
  };
  const desmontar = (p) => {
    if (p.id === ativo) {
      setAtivo('geral');
      api.espacoAtivar('geral');
    }
    setAbertos((a) => {
      const resto = a.filter((x) => x !== p.id);
      return p.id === ativo && !resto.includes('geral') ? [...resto, 'geral'] : resto;
    });
    setTerminais((t) => ({ ...t, [p.id]: [] }));
    setEspera((v) => ({ ...v, [p.id]: undefined }));
    api.espacoFechar(p.id);
  };

  // Remover do canvas: fecha o espaço (se aberto) e tira da lista. A nota fica no vault; "Removidos" restaura.
  const remover = async (p) => {
    const ids = terminais[p.id] || [];
    const sessoes = ids.length ? ` As ${ids.length} sessões dele param agora.` : '';
    if (!window.confirm(`Remover ${p.nome} do canvas?${sessoes} A nota continua no vault e dá para restaurar em "Removidos".`)) return;
    if (abertos.includes(p.id)) desmontar(p);
    await api.projetoOcultar(p.nome);
    carregarProjetos();
  };
  const restaurar = async (p) => {
    await api.projetoMostrar(p.nome);
    carregarProjetos();
  };
  const criarProjeto = async (dados) => {
    const r = await api.projetoCriar(dados);
    if (r?.erro) return r;
    const lista = await api.projetosListar();
    setProjetos(lista);
    setNovoProjeto(false);
    const p = lista.find((x) => x.id === r.id);
    if (p) abrir(p);
    return r;
  };

  // Leva a tela até uma sessão: abre o espaço dela (se preciso), centraliza o bloco e dá o foco ao terminal.
  const irPara = async (idEspaco, idTerm) => {
    const mudar = idEspaco !== ativo;
    setMapa(false);
    if (mudar) await abrir(infoDe(idEspaco) || { id: idEspaco });
    setTimeout(() => pedirAoEspaco(idEspaco, { tipo: 'focar', no: idTerm }), mudar ? 700 : 0);
  };
  // Abre uma conversa em qualquer projeto (mapa dos agentes), trocando para ele se preciso.
  const abrirConversa = async (idEspaco, dados) => {
    setMapa(false);
    if (idEspaco !== ativo) await abrir(infoDe(idEspaco) || { id: idEspaco });
    setTimeout(() => pedirAoEspaco(idEspaco, { tipo: 'sessao', ...dados }), 60);
  };
  const [mapa, setMapa] = useState(false);
  const acao = (tipo, extra = {}) => window.dispatchEvent(new CustomEvent('kc:acao', { detail: { espaco: ativo, tipo, ...extra } }));

  // Ctrl+Shift+E: próxima sessão esperando ("precisa de você" primeiro, depois "sua vez"), em rodízio.
  const rodizio = useRef(0);
  const proximaEsperando = () => {
    const lista = Object.entries(terminais).flatMap(([e, ids]) => ids.filter((i) => avisos[i]).map((i) => ({ e, i, p: avisos[i] === 'permissao' ? 0 : 1 })))
      .concat(Object.entries(espera).flatMap(([e, v]) => (v?.midias || []).map((i) => ({ e, i, p: 2 }))))
      .sort((a, b) => a.p - b.p);
    if (!lista.length) return;
    const alvo = lista[rodizio.current++ % lista.length];
    irPara(alvo.e, alvo.i);
  };

  const [paleta, setPaleta] = useState(false);
  const escolher = (item) => {
    setPaleta(false);
    if (item.tipo === 'projeto') abrir(item.p);
    else if (item.tipo === 'bloco') irPara(item.espaco, item.no);
    else if (item.tipo === 'nota') acao('nota', { caminho: item.x.caminho });
    else if (item.tipo === 'tarefa') acao('tarefa', { tarefa: item.t });
    else if (item.tipo === 'sessao') acao('retomar', { sessionId: item.s.id, pasta: item.s.pasta, titulo: item.s.titulo?.slice(0, 40) });
  };

  // Atalhos: Ctrl+K (ou Ctrl+Shift+K dentro do terminal, onde Ctrl+K apaga a linha) abre a busca;
  // Ctrl+1…9 troca de projeto; Ctrl+Shift+N nova sessão; Ctrl+Shift+E próxima sessão esperando.
  const atual = useRef({});
  atual.current = { projetos, ativo, abrir, acao, proximaEsperando };
  useEffect(() => {
    const tecla = (e) => {
      if (!e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const noTerminal = Boolean(e.target?.closest?.('.xterm'));
      const s = atual.current;
      let feito = true;
      if (k === 'k' && (e.shiftKey || !noTerminal)) setPaleta(true);
      else if (e.shiftKey && k === 'n') s.acao('nova-sessao');
      else if (e.shiftKey && k === 'e') s.proximaEsperando();
      else if (e.shiftKey && k === 'f') window.dispatchEvent(new Event('kc:falar'));
      else if (e.shiftKey && k === 'a') setMapa((v) => !v);
      else if (e.shiftKey && k === 'l') s.acao('lado-a-lado');
      else if (e.shiftKey && k === 'b') window.dispatchEvent(new CustomEvent('kc:lista-blocos', { detail: s.ativo }));
      else if (!e.shiftKey && /^[1-9]$/.test(e.key) && [GERAL, ...s.projetos][Number(e.key) - 1]) s.abrir([GERAL, ...s.projetos][Number(e.key) - 1]);
      else feito = false;
      if (feito) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', tecla, true);
    const ir = (ev) => atual.current.irPara(ev.detail.espaco, ev.detail.no);
    window.addEventListener('kc:ir', ir);
    const desligar = api.aoFocarSessao((idTerm, idEspaco) => atual.current.irPara?.(idEspaco, idTerm));
    return () => { window.removeEventListener('keydown', tecla, true); window.removeEventListener('kc:ir', ir); desligar(); };
  }, []);
  atual.current.irPara = irPara;

  const aoMudarTerminais = useRef((idEspaco, ids) => setTerminais((t) => ({ ...t, [idEspaco]: ids }))).current;
  const esperandoPorEspaco = Object.fromEntries(Object.entries(terminais).map(([e, ids]) => [e, ids.filter((i) => avisos[i]).length + (espera[e]?.midias.length || 0)]));
  const aoMudarEspera = useRef((idEspaco, v) => setEspera((x) => ({ ...x, [idEspaco]: v }))).current;
  const alguemTrabalha = Object.values(espera).some((v) => v?.trabalhando > 0);
  const totalEsperando = Object.values(esperandoPorEspaco).reduce((s, n) => s + n, 0);
  // Custo das sessões abertas de cada espaço (terminais fechados saem da conta).
  const custoPorEspaco = Object.fromEntries(Object.entries(terminais).map(([e, ids]) => [e, ids.reduce((s, i) => s + (custos[i] || 0), 0)]));

  if (!salvos) return <div className="app carregando">abrindo…</div>;
  return (
    <Theme theme={stoneTheme} mode="dark">
    <ModoContexto.Provider value="dark">
    <div className="app">
      <BarraLateral
        projetos={visiveis}
        ocultos={ocultos}
        ativo={ativo}
        infoAtivo={infoDe(ativo)}
        esperandoPorEspaco={esperandoPorEspaco}
        totalEsperando={totalEsperando}
        custoPorEspaco={custoPorEspaco}
        servicos={servicos}
        abertos={abertos}
        aoAbrir={abrir}
        aoFechar={fechar}
        aoBuscar={() => setPaleta(true)}
        aoNovo={() => setNovoProjeto(true)}
        aoRemover={remover}
        aoRestaurar={restaurar}
        aoAcao={acao}
        estado={totalEsperando ? 'espera' : alguemTrabalha ? 'trabalhando' : 'livre'}
        mapa={mapa}
        aoMapa={() => setMapa(!mapa)}
      />
      {paleta && <Paleta projetos={visiveis} aoFechar={() => setPaleta(false)} aoEscolher={escolher} />}
      {novoProjeto && <NovoProjeto aoFechar={() => setNovoProjeto(false)} aoCriar={criarProjeto} />}
      <main className="centro">
      <div className="espacos">
        {abertos.map((id) => {
          const info = infoDe(id);
          if (!info) return null; // projeto ainda carregando (ou nota apagada)
          return (
            <div key={id} className="caixa-espaco" style={{ display: id === ativo ? 'flex' : 'none' }}>
              <ReactFlowProvider>
                <Espaco id={id} info={info} salvo={salvos.espacos[id]} ativo={id === ativo} aoMudarTerminais={aoMudarTerminais} aoMudarEspera={aoMudarEspera} />
              </ReactFlowProvider>
            </div>
          );
        })}
        {mapa && <MapaAgentes espacos={[GERAL, ...visiveis]} atual={ativo} aoFechar={() => setMapa(false)} aoIr={irPara} aoAbrir={(e, agente) => abrirConversa(e, { titulo: agente, agente })} />}
      </div>
      <Falar projetos={todos} aoEnviar={(e, prompt, titulo) => abrirConversa(e, { titulo: titulo.replace(/\s+/g, ' ').slice(0, 40), prompt })} />
      </main>
    </div>
    </ModoContexto.Provider>
    </Theme>
  );
}

createRoot(document.getElementById('raiz')).render(<App />);
