// Katarina Canvas: barra lateral (projetos e tarefas do vault) + um espaço de trabalho por projeto.
// O vault é a fonte da verdade: a barra só lê e mostra (e conclui tarefas pela mesma regra da Katarina).
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@astryxdesign/theme-matcha/fonts.css';
import '@astryxdesign/theme-stone/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-matcha/theme.css';
import '@astryxdesign/theme-stone/theme.css';
import { Theme } from '@astryxdesign/core/theme';
import { matchaTheme } from '@astryxdesign/theme-matcha/built';
import { stoneTheme } from '@astryxdesign/theme-stone/built';
import { api, LARGURA_TERM, ALTURA_TERM, formatarCusto, ModoContexto } from './blocos.jsx';
import { Espaco, TIPO_ARRASTO_TAREFA } from './espaco.jsx';

const GERAL = { id: 'geral', nome: 'Geral', pasta: null, nota: null, tag: null };

const Hamburguer = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M3 4.5h10M3 8h10M3 11.5h10" />
  </svg>
);

// Tema: Matcha no modo claro e Stone no escuro. Por padrão segue o Windows.
const MODOS = { sistema: 'Sistema', claro: 'Claro', escuro: 'Escuro' };
const PROXIMO_MODO = { sistema: 'claro', claro: 'escuro', escuro: 'sistema' };
const ICONE_MODO = { sistema: '◐', claro: '☀', escuro: '☾' };

function useModo() {
  const [preferencia, setPreferencia] = useState(() => {
    try { return MODOS[localStorage.getItem('kc:modo')] ? localStorage.getItem('kc:modo') : 'sistema'; } catch { return 'sistema'; }
  });
  const escuroQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const [sistemaEscuro, setSistemaEscuro] = useState(escuroQuery.matches);
  useEffect(() => {
    const mudou = (e) => setSistemaEscuro(e.matches);
    escuroQuery.addEventListener('change', mudou);
    return () => escuroQuery.removeEventListener('change', mudou);
  }, []);
  const trocar = () => {
    const proximo = PROXIMO_MODO[preferencia];
    setPreferencia(proximo);
    try { localStorage.setItem('kc:modo', proximo); } catch {}
  };
  const escuro = preferencia === 'escuro' || (preferencia === 'sistema' && sistemaEscuro);
  return { preferencia, modo: escuro ? 'dark' : 'light', trocar };
}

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
        <div className="texto">{t.prioridade ? `${t.prioridade} ` : ''}{t.texto}</div>
        <div className="meta">{t.vence ? `📅 ${t.vence} · ` : ''}{t.caminho.replace(/\.md$/, '')}</div>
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
              <span className={`tipo-paleta ${it.tipo}`}>{{ projeto: 'projeto', tarefa: 'tarefa', nota: 'nota', sessao: 'conversa' }[it.tipo]}</span>
              <span className="titulo-paleta">{it.titulo}</span>
              <small>{it.sub}</small>
            </button>
          ))}
          {buscando && <p className="dica">buscando nas notas e conversas…</p>}
          {!buscando && q.length >= 2 && itens.length === 0 && <p className="dica">nada encontrado</p>}
        </div>
        <div className="rodape-paleta">↑↓ escolher · Enter abrir · Esc fechar · Ctrl+1…9 projetos · Ctrl+Shift+N nova sessão · Ctrl+Shift+E sessão esperando</div>
      </div>
    </div>
  );
}

function BarraLateral({ projetos, ocultos, ativo, abertos, infoAtivo, esperandoPorEspaco, totalEsperando, custoPorEspaco, servicos, aoAbrir, aoFechar, aoBuscar, aoNovo, aoRemover, aoRestaurar, modo }) {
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

  // Menu (☰) de cada projeto: fecha ao clicar fora ou com Esc.
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    if (!menu) return undefined;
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
    <button className={`item-projeto ${p.id === ativo ? 'ativo' : ''} ${abertos.includes(p.id) ? 'aberto' : ''}`} onClick={() => aoAbrir(p)}>
      <span className="nome">{p.nome}</span>
      {custoPorEspaco[p.id] > 0 && <span className="custo-projeto" title="custo das sessões abertas neste projeto">{formatarCusto(custoPorEspaco[p.id])}</span>}
      {esperandoPorEspaco[p.id] > 0 && <span className="selo-espera" title="sessões esperando você">{esperandoPorEspaco[p.id]}</span>}
      {p.servico && servicos[p.id] && <span className={`bolinha-servico ${servicos[p.id].replace(' ', '-')}`} title={`${p.servico}: ${servicos[p.id]}`} />}
      <span className={`meta ${p.pastaExiste === false ? 'erro' : ''}`}>
        {p.id === 'geral' ? 'pasta da Katarina'
          : p.pastaExiste === false ? `pasta não encontrada: ${p.pasta}`
          : p.pasta ? `${p.pasta.split(/[\\/]/).pop()} · ${haQuanto(p.ultimaSessao) || 'sem sessão'}` : 'só a nota'}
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
        ><Hamburguer /></button>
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
        <span className="marca">◆ Katarina Canvas</span>
        {totalEsperando > 0 && <span className="selo-espera grande" title="sessões esperando você (Ctrl+Shift+E vai até elas)">{totalEsperando} esperando</span>}
        <button
          className="botao-modo"
          aria-label={`Tema: ${MODOS[modo.preferencia]}`}
          title={`Tema: ${MODOS[modo.preferencia]} (clique: Sistema → Claro → Escuro)`}
          onClick={modo.trocar}
        >{ICONE_MODO[modo.preferencia]}</button>
      </div>
      <button className="botao-busca" onClick={aoBuscar}>⌕ Buscar <kbd>Ctrl+K</kbd></button>
      <div className="abas-lateral">
        <button className={aba === 'projetos' ? 'ativa' : ''} onClick={() => setAba('projetos')}>Projetos</button>
        <button className={aba === 'tarefas' ? 'ativa' : ''} onClick={() => setAba('tarefas')}>Tarefas</button>
      </div>
      <div className="conteudo-lateral">
        {aba === 'projetos' && (
          <>
            <button className="botao-novo-projeto" onClick={aoNovo}>+ Novo projeto</button>
            {itemProjeto(GERAL)}
            {projetos.map(itemProjeto)}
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
      </div>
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
  const modo = useModo();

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

  const infoDe = (id) => {
    if (id === 'geral') return GERAL;
    const p = projetos.find((x) => x.id === id);
    const s = salvos?.espacos[id];
    return p ? { id, nome: p.nome, pasta: p.pasta, nota: p.nota, notas: p.notas, tag: p.tag, servico: p.servico }
      : s ? { id, nome: s.nome, pasta: s.pasta, nota: s.nota, notas: s.notas, tag: s.tag, servico: s.servico } : null;
  };

  const abrir = async (p) => {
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
    if (mudar) await abrir(infoDe(idEspaco) || { id: idEspaco });
    setTimeout(() => window.dispatchEvent(new CustomEvent('kc:acao', { detail: { espaco: idEspaco, tipo: 'focar', no: idTerm } })), mudar ? 700 : 0);
  };
  const acao = (tipo, extra = {}) => window.dispatchEvent(new CustomEvent('kc:acao', { detail: { espaco: ativo, tipo, ...extra } }));

  // Ctrl+Shift+E: próxima sessão esperando ("precisa de você" primeiro, depois "sua vez"), em rodízio.
  const rodizio = useRef(0);
  const proximaEsperando = () => {
    const lista = Object.entries(terminais).flatMap(([e, ids]) => ids.filter((i) => avisos[i]).map((i) => ({ e, i, p: avisos[i] === 'permissao' ? 0 : 1 })))
      .sort((a, b) => a.p - b.p);
    if (!lista.length) return;
    const alvo = lista[rodizio.current++ % lista.length];
    irPara(alvo.e, alvo.i);
  };

  const [paleta, setPaleta] = useState(false);
  const escolher = (item) => {
    setPaleta(false);
    if (item.tipo === 'projeto') abrir(item.p);
    else if (item.tipo === 'nota') acao('nota', { caminho: item.x.caminho });
    else if (item.tipo === 'tarefa') acao('tarefa', { tarefa: item.t });
    else if (item.tipo === 'sessao') acao('retomar', { sessionId: item.s.id, pasta: item.s.pasta, titulo: item.s.titulo?.slice(0, 40) });
  };

  // Atalhos: Ctrl+K (ou Ctrl+Shift+K dentro do terminal, onde Ctrl+K apaga a linha) abre a busca;
  // Ctrl+1…9 troca de projeto; Ctrl+Shift+N nova sessão; Ctrl+Shift+E próxima sessão esperando.
  const atual = useRef({});
  atual.current = { projetos, abrir, acao, proximaEsperando };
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
      else if (!e.shiftKey && /^[1-9]$/.test(e.key) && [GERAL, ...s.projetos][Number(e.key) - 1]) s.abrir([GERAL, ...s.projetos][Number(e.key) - 1]);
      else feito = false;
      if (feito) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', tecla, true);
    const desligar = api.aoFocarSessao((idTerm, idEspaco) => atual.current.irPara?.(idEspaco, idTerm));
    return () => { window.removeEventListener('keydown', tecla, true); desligar(); };
  }, []);
  atual.current.irPara = irPara;

  const aoMudarTerminais = useRef((idEspaco, ids) => setTerminais((t) => ({ ...t, [idEspaco]: ids }))).current;
  const esperandoPorEspaco = Object.fromEntries(Object.entries(terminais).map(([e, ids]) => [e, ids.filter((i) => avisos[i]).length]));
  const totalEsperando = Object.values(esperandoPorEspaco).reduce((s, n) => s + n, 0);
  // Custo das sessões abertas de cada espaço (terminais fechados saem da conta).
  const custoPorEspaco = Object.fromEntries(Object.entries(terminais).map(([e, ids]) => [e, ids.reduce((s, i) => s + (custos[i] || 0), 0)]));

  if (!salvos) return <div className="app carregando">abrindo…</div>;
  return (
    <Theme theme={modo.modo === 'dark' ? stoneTheme : matchaTheme} mode={modo.modo}>
    <ModoContexto.Provider value={modo.modo}>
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
        modo={modo}
      />
      {paleta && <Paleta projetos={visiveis} aoFechar={() => setPaleta(false)} aoEscolher={escolher} />}
      {novoProjeto && <NovoProjeto aoFechar={() => setNovoProjeto(false)} aoCriar={criarProjeto} />}
      <main className="espacos">
        {abertos.map((id) => {
          const info = infoDe(id);
          if (!info) return null; // projeto ainda carregando (ou nota apagada)
          return (
            <div key={id} className="caixa-espaco" style={{ display: id === ativo ? 'flex' : 'none' }}>
              <ReactFlowProvider>
                <Espaco id={id} info={info} salvo={salvos.espacos[id]} ativo={id === ativo} aoMudarTerminais={aoMudarTerminais} />
              </ReactFlowProvider>
            </div>
          );
        })}
      </main>
    </div>
    </ModoContexto.Provider>
    </Theme>
  );
}

createRoot(document.getElementById('raiz')).render(<App />);
