// Um espaço de trabalho: o canvas de um projeto (terminais, subagentes, navegador, nota, tarefas) e o layout dele.
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap, applyNodeChanges, applyEdgeChanges, useReactFlow,
} from '@xyflow/react';
import {
  api, tiposDeNo, noTerminal, noNota, noTarefa, noGit, NO_NAVEGADOR, EspacoContexto, ModoContexto,
  PASTA_PADRAO, ALTURA_TERM, LARGURA_TERM, LARGURA_AG, ALTURA_AG,
} from './blocos.jsx';
import { AcoesContexto, blocosAbertos, pedidosGuardados } from './base.js';
import { arrumar } from './arrumar.js';
import { receberMidia, tamanhoMidia } from './midia.jsx';
import { NO_OLHO } from './olho.jsx';
import { ListaBlocos, descreverBlocos, caixasLadoALado } from './navegar.jsx';
import { Icone } from './icones.jsx';

export const TIPO_ARRASTO_TAREFA = 'application/x-katarina-tarefa';

// ---------- Layout salvo ----------
// Terminais (título, pasta), nota, tarefas e navegador com posição e tamanho; ligações entre eles; visão.
// Ao reabrir, cada terminal volta com uma sessão nova do claude.

function salvarLayout(nos, arestas, visao, pilha) {
  // Com as conversas lado a lado, vale o lugar que elas tinham antes.
  const lugar = (n) => pilha?.antes[n.id] || { x: n.position.x, y: n.position.y, width: n.width, height: n.height };
  const caixa = (n) => ({ id: n.id, type: n.type, ...lugar(n), fixo: n.data.fixo, tamFixo: n.data.tamFixo, preso: n.data.preso });
  const salvos = [];
  for (const n of nos) {
    // sessionId: ao reabrir, o terminal retoma a mesma conversa (claude --resume).
    if (n.type === 'terminal') {
      salvos.push({ ...caixa(n), titulo: n.data.titulo, cwd: n.data.cwd, comando: n.data.comando, agente: n.data.agente, sessionId: n.data.sessao?.sessionId || n.data.retomar });
    }
    else if (n.type === 'nota') salvos.push({ ...caixa(n), caminho: n.data.caminho });
    else if (n.type === 'tarefa') salvos.push({ ...caixa(n), tarefa: n.data });
    else if (n.type === 'git') salvos.push({ ...caixa(n), pasta: n.data.pasta });
    else if (n.type === 'midia') salvos.push({ ...caixa(n), midia: n.data });
    else if (n.type === 'navegador' || n.type === 'olho') salvos.push(caixa(n));
  }
  const ids = new Set(salvos.map((n) => n.id));
  const ligacoes = arestas
    .filter((a) => ids.has(a.source) && ids.has(a.target) && /sessao|tarefa|git/.test(a.className || ''))
    .map(({ id, source, sourceHandle, target, targetHandle, className, type }) => ({ id, source, sourceHandle, target, targetHandle, className, type }));
  return { nos: salvos, arestas: ligacoes, visao };
}

// fixo = o usuário moveu o bloco; tamFixo = mudou o tamanho; preso = fixou no lugar (nem o Arrumar solta).
// O resto é da arrumação automática.
function restaurarNos(salvos) {
  const nos = salvos.map((s) => { const n = restaurarNo(s); return { ...n, draggable: s.preso ? false : undefined, data: { ...n.data, fixo: s.fixo, tamFixo: s.tamFixo, preso: s.preso } }; });
  return nos.some((n) => n.type === 'olho') ? nos : [...nos, NO_OLHO];
}

function restaurarNo(s) {
    // Conversa salva antes do chat (bloco deitado): sem tamanho escolhido pelo usuário, usa o novo.
    const chatSemTamanho = s.type === 'terminal' && (s.comando ?? 'claude') === 'claude' && !s.tamFixo;
    const extra = { id: s.id, width: chatSemTamanho ? undefined : s.width, height: chatSemTamanho ? undefined : s.height };
    const pos = { x: s.x, y: s.y };
    if (s.type === 'terminal') {
      // Terminal de app (PowerShell, CMD…) reabre com o mesmo comando; só a sessão do claude retoma a conversa.
      const claude = (s.comando ?? 'claude') === 'claude';
      return noTerminal(s.titulo, s.cwd, pos, { ...extra, comando: s.comando, agente: s.agente, retomar: claude ? s.sessionId : undefined });
    }
    if (s.type === 'nota') return noNota(s.caminho, pos, extra);
    if (s.type === 'tarefa') return noTarefa(s.tarefa, pos, extra);
    if (s.type === 'git') return noGit(s.pasta, pos, extra);
    if (s.type === 'midia') return { id: s.id, type: 'midia', position: pos, dragHandle: '.cabecalho', width: s.width, height: s.height, data: s.midia };
    if (s.type === 'olho') return { ...NO_OLHO, position: pos };
    return { ...NO_NAVEGADOR, position: pos, width: s.width, height: s.height };
}

// Espaço novo: terminal da Katarina na pasta do projeto, a nota do projeto e o navegador.
// Projeto sem pasta abre só a nota (e o navegador).
function nosNovos(info) {
  if (!info.nota) return [noTerminal('Katarina', PASTA_PADRAO, { x: 40, y: 60 }), NO_NAVEGADOR];
  if (!info.pasta) return [noNota(info.nota, { x: 40, y: 60 }), { ...NO_NAVEGADOR, position: { x: 620, y: 60 } }];
  return [
    noTerminal(info.nome, info.pasta, { x: 40, y: 60 }),
    noNota(info.nota, { x: 40 + LARGURA_TERM + 60, y: 60 }),
    { ...NO_NAVEGADOR, position: { x: 40 + LARGURA_TERM + 60 + 520 + 60, y: 60 } },
    noGit(info.pasta, { x: 40 + LARGURA_TERM + 60, y: 60 + 480 + 60 }),
  ];
}

// Serviço do projeto ("servico:" no frontmatter da nota, definido em servicos.json): ▶ Iniciar / ■ Parar e a
// bolinha de estado. Confere ao abrir o espaço e a cada 15 s enquanto ele está na tela.
// Os ícones que vieram de fábrica no apps.json viram os de traço; o que o usuário escolheu fica.
const DE_FABRICA = new Set(['🌐', '✦', '❯', '▣', '📝', '⎇', '◆']);
const ICONE_APP = { navegador: 'navegador', site: 'navegador', sessao: 'conversa', terminal: 'terminal', nota: 'nota', git: 'git', programa: 'fora' };
const iconeDoApp = (a) => (a.icone && !DE_FABRICA.has(a.icone) ? a.icone : <Icone nome={ICONE_APP[a.tipo] || 'apps'} tamanho={20} />);

const ROTULO_SERVICO = {
  verificando: 'verificando…', parado: 'parado', subindo: 'subindo…', rodando: 'rodando', parando: 'parando…', erro: 'erro', 'sem docker': 'Docker fora do ar',
};

function BotaoServico({ id, nome, ativo }) {
  const [st, setSt] = useState({ estado: 'verificando' });
  useEffect(() => api.aoEstadoServico((esp, s) => { if (esp === id && s) setSt(s); }), [id]);
  useEffect(() => {
    if (!ativo) return undefined;
    const checar = () => api.servicoEstado(id).catch(() => {});
    checar();
    const t = setInterval(checar, 15000);
    return () => clearInterval(t);
  }, [id, ativo]);
  const { estado, detalhe } = st;
  const rodando = estado === 'rodando';
  const ocupado = ['verificando', 'subindo', 'parando'].includes(estado);
  const alternar = () => {
    if (!rodando) api.servicoIniciar(id);
    else if (window.confirm(`Parar o ${nome}? Ele fica fora do ar (webhooks incluídos) até você iniciar de novo.`)) api.servicoParar(id);
  };
  return (
    <span className={`servico ${estado.replace(' ', '-')}`} title={detalhe || ''}>
      <span className="bolinha" />
      <button className="botao-servico" disabled={ocupado} onClick={alternar}><Icone nome={rodando ? 'parar' : 'tocar'} tamanho={11} />{rodando ? `Parar ${nome}` : `Iniciar ${nome}`}</button>
      {rodando && <button className="abrir-servico" title="Abrir no navegador do espaço" onClick={() => api.servicoAbrir(id)}><Icone nome="navegador" /></button>}
      {rodando && (st.auxiliares || []).map((a) => (
        <button
          key={a.nome}
          className={`auxiliar ${a.ativo ? 'ativo' : 'fora'}`}
          disabled={a.ativo}
          title={a.ativo ? `${a.nome} no ar${a.doCanvas ? ' (aberto pelo canvas: o Parar fecha)' : ' (aberto fora do canvas: o Parar não fecha)'}` : `${a.nome} fora do ar: clique para subir`}
          onClick={() => api.servicoAuxiliares(id)}
        ><Icone nome={a.ativo ? 'certo' : 'fechar'} tamanho={11} />{a.nome}</button>
      ))}
      <small className="estado-servico">{ROTULO_SERVICO[estado] || estado}{estado === 'erro' && detalhe ? `: ${detalhe}` : ''}</small>
    </span>
  );
}

export function Espaco({ id, info, salvo, ativo, aoMudarTerminais, aoMudarEspera }) {
  const [nos, setNos] = useState(() => arrumar(salvo?.nos?.length ? restaurarNos(salvo.nos) : [...nosNovos(info), NO_OLHO]));
  const [arestas, setArestas] = useState(() => salvo?.arestas || []);
  const [pasta, setPasta] = useState(info.pasta || PASTA_PADRAO);
  // Espaço novo, ou salvo antes da arrumação automática: a tela começa mostrando a conversa e o olho.
  const [espacoNovo] = useState(() => !salvo?.nos?.some((n) => n.type === 'olho'));
  const visao = useRef(salvo?.visao || { x: 0, y: 0, zoom: 1 });
  const timersNavegador = useRef(new Map());
  const { screenToFlowPosition, fitView, getViewport, setViewport } = useReactFlow();
  const modo = useContext(ModoContexto);
  const arrastando = useRef(false);
  const nosRef = useRef(nos);
  nosRef.current = nos;
  // Conversas lado a lado: { ids, antes: lugar e tamanho de cada uma, vistos: blocos que já existiam, visao } ou null.
  const [pilha, setPilha] = useState(null);
  const pilhaRef = useRef(null);
  pilhaRef.current = pilha;
  const ativoRef = useRef(ativo);
  ativoRef.current = ativo;

  // Salva o layout meio segundo depois da última mudança.
  useEffect(() => {
    const espera = setTimeout(() => api.espacosGravar(id, { ...info, ...salvarLayout(nos, arestas, visao.current, pilhaRef.current) }), 500);
    return () => clearTimeout(espera);
  }, [nos, arestas]);

  // Arrumação: roda quando um bloco entra, sai, muda de tamanho ou é movido pelo usuário (que fica onde ele pôs).
  const forma = nos.map((n) => `${n.id}:${n.width}x${n.height}${n.data.fixo ? `@${Math.round(n.position.x)},${Math.round(n.position.y)}` : ''}`).join('|');
  useLayoutEffect(() => { if (!arrastando.current && !pilha) setNos(arrumar); }, [forma, pilha]);

  // Bloco de vídeo ou imagem acompanha a proporção do arquivo, até o usuário escolher um tamanho.
  const proporcoes = nos.filter((n) => n.type === 'midia').map((n) => `${n.id}:${n.data.prop}:${n.data.comparar}:${n.data.versoes[n.data.atual]?.notas.length > 0}`).join('|');
  useLayoutEffect(() => {
    setNos((ns) => ns.map((n) => {
      if (n.type !== 'midia' || n.data.tamFixo) return n;
      const t = tamanhoMidia(n.data.tipo, n.data.prop || 9 / 16, n.data.comparar);
      if (n.data.versoes[n.data.atual]?.notas.length) t.height += 84;
      return t.width === n.width && t.height === n.height ? n : { ...n, ...t };
    }));
  }, [proporcoes]);

  // O que espera o usuário aqui: conversas paradas e vídeos sem OK. Alimenta o olho e a barra lateral.
  const pendencias = nos.flatMap((n) => {
    if (n.type === 'terminal' && n.data.aviso) return [{ id: n.id, titulo: n.data.titulo, motivo: n.data.aviso.tipo === 'permissao' ? 'precisa de permissão' : 'sua vez', peso: n.data.aviso.tipo === 'permissao' ? 0 : 2 }];
    if (n.type === 'midia') { const v = n.data.versoes[n.data.atual]; if (v?.estado === 'espera') return [{ id: n.id, titulo: `${n.data.titulo}${n.data.versoes.length > 1 ? `, v${v.v}` : ''}`, motivo: 'para aprovar', peso: 1 }]; }
    return [];
  }).sort((a, b) => a.peso - b.peso);
  const trabalhando = nos.filter((n) => n.type === 'terminal' && n.data.sessao?.status === 'busy').length;
  const resumo = JSON.stringify([pendencias, trabalhando]);
  useEffect(() => { aoMudarEspera(id, { midias: pendencias.filter((p) => p.peso === 1).map((p) => p.id), trabalhando }); }, [resumo]);

  // Uma resposta vai para a conversa que fez o arquivo ou, se ela fechou, para a primeira aberta no projeto.
  const acoesRef = useRef(null);
  acoesRef.current = {
    enviar: async (sessao, texto) => {
      const conversas = nosRef.current.filter((n) => n.type === 'terminal' && n.data.comando === 'claude' && !n.data.encerrado);
      const alvo = conversas.find((n) => n.id === sessao) || conversas[0];
      return alvo ? api.conversaEnviar(alvo.id, texto) : { erro: 'Nenhuma conversa aberta neste projeto. Abra uma em Nova conversa.' };
    },
    mostrar: (caminho, sessao) => porMidias([caminho], sessao),
    irNo: (no) => fazer.current({ tipo: 'focar', no }),
    focarNo: (no) => focarNo(no), fixarNo: (no) => fixarNo(no),
  };
  // Foco num bloco: aproxima; de novo no mesmo botão, volta para a vista de antes.
  const [focado, setFocado] = useState(null);
  const vistaAntes = useRef(null);
  const focarNo = (no) => {
    if (focado === no) {
      setFocado(null);
      setViewport(vistaAntes.current, { duration: 300 });
      return;
    }
    if (!focado) vistaAntes.current = getViewport();
    setFocado(no);
    fitView({ nodes: [{ id: no }], duration: 300, maxZoom: 1.5, padding: 0.03 });
  };
  // Solto, o bloco continua onde está (como se tivesse sido movido) até o próximo Arrumar.
  const fixarNo = (no) => setNos((ns) => ns.map((n) => {
    if (n.id !== no) return n;
    const preso = !n.data.preso;
    return { ...n, draggable: preso ? false : undefined, data: { ...n.data, preso, fixo: true } };
  }));

  const acoes = useMemo(() => ({
    pendencias, trabalhando, focado,
    focarNo: (...a) => acoesRef.current.focarNo(...a), fixarNo: (...a) => acoesRef.current.fixarNo(...a),
    enviar: (...a) => acoesRef.current.enviar(...a), mostrar: (...a) => acoesRef.current.mostrar(...a), irNo: (...a) => acoesRef.current.irNo(...a),
  }), [resumo, focado]);
  const contexto = useMemo(() => ({ ativo, id }), [ativo, id]);

  const verNo = (no) => setTimeout(() => {
    const p = pilhaRef.current;
    if (p?.ids.includes(no)) { // já está na fila: se ela passa da tela, rola até ele
      const c = nosRef.current.find((n) => n.id === no);
      setViewport({ x: Math.min(0, area.current.clientWidth - c.position.x - c.width - 12), y: 0, zoom: 1 }, { duration: 300 });
      return;
    }
    const espera = p ? 60 : 0;
    if (espera) desempilhar();
    setFocado(null);
    setTimeout(() => fitView({ nodes: [{ id: no }], duration: 400, maxZoom: 1, padding: 0.15 }), espera);
  }, 120);

  // ---------- Conversas lado a lado ----------
  // Os outros blocos só somem da vista (CSS): tirá-los da página fecharia as sessões deles.
  const terminaisAbertos = nos.filter((n) => n.type === 'terminal' && !n.data.encerrado);
  const lugarDe = (n) => ({ x: n.position.x, y: n.position.y, width: n.width, height: n.height });
  const empilhar = () => {
    // Com duas ou mais selecionadas (Ctrl+clique), só elas; senão, todas as abertas.
    const escolhidos = terminaisAbertos.filter((n) => n.selected);
    const quais = escolhidos.length > 1 ? escolhidos : terminaisAbertos;
    if (quais.length < 2) return;
    setFocado(null);
    setPilha({ ids: quais.map((n) => n.id), antes: Object.fromEntries(quais.map((n) => [n.id, lugarDe(n)])), vistos: new Set(nos.map((n) => n.id)), visao: getViewport() });
  };
  const desempilhar = () => {
    const p = pilhaRef.current;
    if (!p) return;
    pilhaRef.current = null;
    setPilha(null);
    setNos((ns) => ns.map((n) => {
      const a = p.antes[n.id];
      return a ? { ...n, className: undefined, draggable: n.data.preso ? false : undefined, position: { x: a.x, y: a.y }, width: a.width, height: a.height } : n;
    }));
    visao.current = p.visao;
    setViewport(p.visao);
  };
  const [tamArea, setTamArea] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!pilha) return undefined;
    const obs = new ResizeObserver(([e]) => { const { width: w, height: h } = e.contentRect; if (w && h) setTamArea({ w: Math.round(w), h: Math.round(h) }); });
    obs.observe(area.current);
    return () => obs.disconnect();
  }, [Boolean(pilha)]);
  // Conversa aberta com a fila na tela entra nela; a que fecha sai. Sem nenhuma, volta ao normal.
  const idsAbertos = nos.filter((n) => n.type === 'terminal').map((n) => n.id).join(',');
  useLayoutEffect(() => {
    if (!pilha) return;
    const existem = nos.filter((n) => n.type === 'terminal');
    const novas = existem.filter((n) => !pilha.vistos.has(n.id));
    const ids = pilha.ids.filter((i) => existem.some((n) => n.id === i));
    if (novas.length || ids.length !== pilha.ids.length) {
      if (!ids.length && !novas.length) { desempilhar(); return; }
      setPilha({ ...pilha, ids: [...ids, ...novas.map((n) => n.id)], antes: { ...pilha.antes, ...Object.fromEntries(novas.map((n) => [n.id, lugarDe(n)])) }, vistos: new Set([...pilha.vistos, ...novas.map((n) => n.id)]) });
      return;
    }
    if (!tamArea.w) return;
    const caixas = caixasLadoALado(pilha.ids.length, tamArea);
    setNos((ns) => ns.map((n) => {
      const c = caixas[pilha.ids.indexOf(n.id)];
      return c ? { ...n, className: 'na-pilha', draggable: false, position: { x: c.x, y: c.y }, width: c.width, height: c.height } : n;
    }));
    setViewport({ x: 0, y: 0, zoom: 1 });
  }, [pilha, tamArea, idsAbertos]);

  // A lista de blocos e o Ctrl+K leem daqui (inclusive os dos outros projetos abertos).
  const blocos = descreverBlocos(nos);
  blocosAbertos.set(id, { nome: info.nome, blocos });
  useEffect(() => () => { blocosAbertos.delete(id); }, [id]);
  // Põe arquivos no canvas a pedido do usuário (botão, arrastar, clique no chat) e leva a tela até o último.
  const porMidias = async (caminhos, sessao) => {
    const infos = (await Promise.all(caminhos.map((c) => api.midiaInfo(c)))).filter(Boolean);
    if (!infos.length) return;
    let lista = nosRef.current;
    let ultimo;
    for (const i of infos) { const x = receberMidia(lista, i, sessao); lista = x.nos; ultimo = x.id; }
    setNos(lista);
    verNo(ultimo);
  };

  // A barra lateral conta, por espaço, os terminais que estão esperando o usuário.
  const idsTerminais = nos.filter((n) => n.type === 'terminal').map((n) => n.id).join(',');
  useEffect(() => { aoMudarTerminais(id, idsTerminais ? idsTerminais.split(',') : []); }, [idsTerminais]);

  const mudarDados = (idNo, fn) =>
    setNos((ns) => (ns.some((n) => n.id === idNo) ? ns.map((n) => (n.id === idNo ? { ...n, data: { ...n.data, ...fn(n.data) } } : n)) : ns));
  const meu = (idNo) => nosRef.current.some((n) => n.id === idNo);

  const abaixoDeTudo = () => nosRef.current
    .filter((n) => n.type === 'terminal')
    .reduce((m, n) => Math.max(m, n.position.y + (n.height || ALTURA_TERM)), 0);

  useEffect(() => {
    const desligar = [
      // Vídeo, imagem ou áudio que a Katarina mostrou (no texto, no Telegram ou por canvas_mostrar).
      api.aoMidiaNova((idT, m) => { if (m && (idT ? meu(idT) : ativoRef.current)) setNos((ns) => receberMidia(ns, m, idT).nos); }),
      api.aoFimTerminal((idT) => mudarDados(idT, () => ({ encerrado: true }))),
      api.aoStatusSessao((idT, sessao) => mudarDados(idT, () => ({ sessao }))),
      api.aoAvisoSessao((idT, aviso) => mudarDados(idT, () => ({ aviso }))),
      api.aoUsoSessao((idT, uso) => mudarDados(idT, () => ({ uso }))),
      api.aoArquivosSessao((idT, arquivos) => mudarDados(idT, () => ({ arquivos }))),
      // A Katarina pediu uma sessão nova (canvas_abrir_sessao): abre no espaço de quem pediu
      // (ou no que está na tela, se quem pediu não está no canvas), abaixo dele e ligada a ele.
      api.aoAbrirSessao(({ pai, titulo, cwd, prompt }) => {
        if (pai ? !meu(pai) : !ativoRef.current) return;
        const noPai = nosRef.current.find((n) => n.id === pai);
        const novo = noTerminal(titulo, cwd, { x: (noPai?.position.x ?? 40) + (noPai ? 80 : 0), y: abaixoDeTudo() + 80 }, { promptInicial: prompt, semFoco: true });
        setNos((ns) => [...ns, novo]);
        if (noPai) {
          setArestas((as) => [...as, {
            id: `s:${pai}:${novo.id}`, source: pai, sourceHandle: 'baixo', target: novo.id, targetHandle: 'cima',
            className: 'ligacao sessao', type: 'smoothstep',
          }]);
        }
      }),
      api.aoNovoAgente((idTerm, ag) => {
        const idNo = `ag:${idTerm}:${ag.id}`;
        setNos((ns) => {
          if (ns.some((n) => n.id === idNo)) return ns;
          const pai = ns.find((n) => n.id === idTerm);
          if (!pai) return ns;
          const irmaos = ns.filter((n) => n.type === 'agente' && n.data.pai === idTerm).length;
          const x = pai.position.x + (pai.width || LARGURA_TERM) + 140 + (ag.profundidade - 1) * (LARGURA_AG + 60);
          const y = pai.position.y + irmaos * (ALTURA_AG + 30);
          return [...ns, {
            id: idNo, type: 'agente', position: { x, y }, dragHandle: '.cabecalho', width: LARGURA_AG, height: ALTURA_AG,
            data: { pai: idTerm, tipo: ag.tipo, titulo: null, status: 'rodando', eventos: [] },
          }];
        });
        if (!meu(idTerm)) return;
        setArestas((as) => (as.some((a) => a.id === `e:${idNo}`) ? as : [...as, {
          id: `e:${idNo}`, source: idTerm, sourceHandle: 'direita', target: idNo, className: 'ligacao rodando',
        }]));
      }),
      api.aoInfoAgente((idTerm, idAg, info2) => mudarDados(`ag:${idTerm}:${idAg}`, () => info2)),
      api.aoEventoAgente((idTerm, idAg, ev) =>
        mudarDados(`ag:${idTerm}:${idAg}`, (d) => ({ eventos: [...d.eventos, ev].slice(-200) }))),
      api.aoStatusAgente((idTerm, idAg, status) => {
        const idNo = `ag:${idTerm}:${idAg}`;
        mudarDados(idNo, () => ({ status }));
        setArestas((as) => as.map((a) => (a.target === idNo ? { ...a, className: `ligacao ${status}` } : a)));
      }),
      // Quem usa o navegador ganha uma seta até ele, animada enquanto usa (some a animação após 8s parado).
      api.aoUsoNavegador((idTerm, idAg) => {
        const origem = idAg ? `ag:${idTerm}:${idAg}` : idTerm;
        if (!meu(origem)) return;
        const idAresta = `nav:${origem}`;
        setArestas((as) => [...as.filter((a) => a.id !== idAresta),
          { id: idAresta, source: origem, sourceHandle: 'direita', target: 'navegador', className: 'ligacao navegando' }]);
        clearTimeout(timersNavegador.current.get(idAresta));
        timersNavegador.current.set(idAresta, setTimeout(() => {
          setArestas((as) => as.map((a) => (a.id === idAresta ? { ...a, className: 'ligacao navegou' } : a)));
        }, 8000));
      }),
    ];
    return () => desligar.forEach((f) => f());
  }, []);

  const onNodesChange = useCallback((mud) => {
    const medidos = new Set(mud.filter((m) => m.type === 'dimensions' && m.resizing).map((m) => m.id));
    setNos((ns) => {
      const novos = applyNodeChanges(mud, ns);
      return medidos.size && !pilhaRef.current ? novos.map((n) => (medidos.has(n.id) ? { ...n, data: { ...n.data, fixo: true, tamFixo: true } } : n)) : novos;
    });
  }, []);
  const soltou = (_e, _n, movidos) => {
    arrastando.current = false;
    const ids = new Set(movidos.map((n) => n.id));
    setNos((ns) => ns.map((n) => (ids.has(n.id) ? { ...n, data: { ...n.data, fixo: true } } : n)));
  };
  const arrumarTudo = () => {
    setNos((ns) => arrumar(ns.map((n) => (n.data.fixo ? { ...n, data: { ...n.data, fixo: false } } : n))));
    setTimeout(() => fitView({ duration: 400, maxZoom: 1, padding: 0.06 }), 320);
  };
  const onEdgesChange = useCallback((mud) => setArestas((as) => applyEdgeChanges(mud, as)), []);
  const onNodesDelete = useCallback((apagados) => {
    const ids = new Set(apagados.map((n) => n.id));
    // Fechar um terminal tira também os subagentes dele.
    setNos((ns) => ns.filter((n) => !ids.has(n.data?.pai)));
  }, []);

  const abrirSessao = () => {
    const nome = pasta.split(/[\\/]/).filter(Boolean).pop() || 'sessão';
    const novo = noTerminal(nome, pasta, { x: 40, y: abaixoDeTudo() + 60 });
    setNos((ns) => [...ns, novo]);
    verNo(novo.id);
  };

  // Sem o bloco do navegador no canvas, o Chrome do espaço não transmite a tela (e pode hibernar).
  const temNavegador = nos.some((n) => n.type === 'navegador');
  useEffect(() => { api.navBloco(id, temNavegador); }, [temNavegador]);

  const mostrarNavegador = () => {
    if (!nosRef.current.some((n) => n.type === 'navegador')) setNos((ns) => [...ns, { ...NO_NAVEGADOR, position: meioDaTela() }]);
    verNo(NO_NAVEGADOR.id);
  };

  // Apps: a lista vem do apps.json (lido a cada abertura do menu, para pegar o que foi adicionado).
  const [apps, setApps] = useState(null); // null = menu fechado
  const [verPasta, setVerPasta] = useState(false);
  const menuApps = useRef(null);
  useEffect(() => {
    if (!apps) return;
    const fora = (ev) => { if (!menuApps.current?.contains(ev.target)) setApps(null); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [apps]);

  const usarApp = (a, indice) => {
    setApps(null);
    if (a.tipo === 'navegador') mostrarNavegador();
    else if (a.tipo === 'sessao') abrirSessao();
    else if (a.tipo === 'terminal') incluir(noTerminal(a.nome, a.pasta || pasta, meioDaTela(), { comando: a.comando || '' }));
    else if (a.tipo === 'nota') setPedindo({ tipo: 'nota', texto: '' });
    else if (a.tipo === 'git') incluir(noGit(info.pasta || pasta, meioDaTela()));
    else if (a.tipo === 'site' && a.url) { mostrarNavegador(); api.navNovaAba(id, a.url); }
    else if (a.tipo === 'programa') api.appsPrograma(indice);
    else if (a.tipo === 'editar') api.appsEditar();
  };

  const incluir = (no) => { setNos((ns) => [...ns, no]); verNo(no.id); };
  const limparConcluidos = () => setNos((ns) => ns.filter((n) => !(n.type === 'agente' && n.data.status !== 'rodando' && !n.data.preso)
    && !(n.type === 'midia' && !n.data.preso && n.data.versoes[n.data.atual]?.estado === 'aprovado')));

  // Tarefa arrastada da barra lateral (ou escolhida no Ctrl+K): bloco da tarefa e, abaixo, uma sessão da
  // Katarina com a tarefa como primeiro pedido, ligada a ela.
  const soltar = (ev) => {
    if (ev.dataTransfer.files.length) {
      ev.preventDefault();
      porMidias([...ev.dataTransfer.files].map((f) => api.caminhoDoArquivo(f)));
      return;
    }
    const bruto = ev.dataTransfer.getData(TIPO_ARRASTO_TAREFA);
    if (!bruto) return;
    ev.preventDefault();
    criarTarefa(JSON.parse(bruto), screenToFlowPosition({ x: ev.clientX, y: ev.clientY }));
  };

  // Ponto do canvas no meio da área visível (onde entram blocos criados por atalho, busca ou modelo).
  const area = useRef(null);
  const meioDaTela = () => {
    const r = area.current?.getBoundingClientRect();
    return r ? screenToFlowPosition({ x: r.left + r.width / 2 - 200, y: r.top + r.height / 2 - 150 }) : { x: 40, y: 60 };
  };

  const ligar = (de, deAlca, para, paraAlca, classe) => setArestas((as) => [...as, {
    id: `${classe}:${de}:${para}`, source: de, sourceHandle: deAlca, target: para, targetHandle: paraAlca, className: `ligacao ${classe}`, type: 'smoothstep',
  }]);

  // Modelos de espaço: um pedido pronto para começar um tipo de trabalho comum.
  const MODELOS = {
    pr: {
      rotulo: 'Revisar PR', pergunta: 'Endereço do pull request',
      criar: (url) => {
        const pos = meioDaTela();
        const sessao = noTerminal('Revisão de PR', info.pasta || PASTA_PADRAO, pos, {
          promptInicial: `Revise o pull request ${url}: leia a descrição e o diff (use gh pr view/diff se for do GitHub, ou o navegador). `
            + 'Aponte bugs, riscos e melhorias, do mais grave ao menos grave, em português. Não altere nada: só relate.',
        });
        setNos((ns) => [...ns, sessao]);
        if (/^https?:\/\//.test(url)) api.navIr(id, url); // o navegador do espaço já abre o PR
      },
    },
    pesquisa: {
      rotulo: 'Pesquisa', pergunta: 'Tema da pesquisa',
      criar: async (tema) => {
        const pos = meioDaTela();
        const caminho = await api.notaCriar(`Pesquisa - ${tema}`);
        const nota = noNota(caminho, { x: pos.x + LARGURA_TERM + 80, y: pos.y });
        const sessao = noTerminal(`Pesquisa: ${tema.slice(0, 30)}`, info.pasta || PASTA_PADRAO, pos, {
          promptInicial: `Pesquise sobre: ${tema}. Use o navegador (MCP navegador) e as fontes que achar boas. `
            + `Registre o que encontrar, com os links, na nota ${caminho.replace(/\.md$/, '')} do vault (vault_escrever no modo anexar), em tópicos curtos.`,
        });
        setNos((ns) => [...ns, sessao, nota]);
        ligar(sessao.id, 'direita', nota.id, 'esquerda', 'sessao');
      },
    },
  };
  const [pedindo, setPedindo] = useState(null); // { tipo: 'nota' | chave de MODELOS, texto }

  const confirmarPedido = async () => {
    const texto = pedindo?.texto.trim();
    if (!texto) return;
    const tipo = pedindo.tipo;
    setPedindo(null);
    if (tipo === 'nota') {
      const caminho = await api.notaCriar(texto);
      incluir(noNota(caminho, meioDaTela()));
    } else {
      MODELOS[tipo].criar(texto);
    }
  };

  const criarTarefa = (tarefa, pos) => {
    const bloco = noTarefa(tarefa, pos);
    const prompt = `Tarefa do vault (${tarefa.caminho.replace(/\.md$/, '')}): ${tarefa.texto}${tarefa.vence ? ` (vence ${tarefa.vence})` : ''}\n\n`
      + 'Trabalhe nela. Quando estiver feita, marque como concluída com a ferramenta tarefa_concluir.';
    const sessao = noTerminal(`Tarefa: ${tarefa.texto.slice(0, 40)}`, info.pasta || PASTA_PADRAO, { x: pos.x, y: pos.y + 170 }, { promptInicial: prompt });
    setNos((ns) => [...ns, bloco, sessao]);
    verNo(sessao.id);
    setArestas((as) => [...as, {
      id: `t:${bloco.id}:${sessao.id}`, source: bloco.id, sourceHandle: 'baixo', target: sessao.id, targetHandle: 'cima',
      className: 'ligacao tarefa', type: 'smoothstep',
    }]);
  };

  // Ações vindas de fora do espaço (atalhos, Ctrl+K, notificação), por evento da janela com o id do espaço.
  const fazer = useRef(null);
  fazer.current = (a) => {
    if (a.tipo === 'nova-sessao') abrirSessao();
    else if (a.tipo === 'lado-a-lado') { if (pilha) desempilhar(); else empilhar(); }
    else if (a.tipo === 'focar') {
      // Subagente que já foi tirado do canvas: vai para a conversa dele.
      if (a.no.startsWith('ag:') && !meu(a.no)) a = { ...a, no: a.no.split(':')[1] };
      verNo(a.no);
      setTimeout(() => window.dispatchEvent(new CustomEvent('kc:focar-terminal', { detail: a.no })), 600);
    } else if (a.tipo === 'nota') {
      const aberta = nosRef.current.find((n) => n.type === 'nota' && n.data.caminho === a.caminho);
      if (aberta) verNo(aberta.id);
      else incluir(noNota(a.caminho, meioDaTela()));
    }
    else if (a.tipo === 'sessao') incluir(noTerminal(a.titulo, info.pasta || PASTA_PADRAO, meioDaTela(), { promptInicial: a.prompt, agente: a.agente }));
    else if (a.tipo === 'tarefa') criarTarefa(a.tarefa, meioDaTela());
    else if (a.tipo === 'retomar') {
      // Conversa antiga achada no Ctrl+K: um terminal que retoma ela (claude --resume) na pasta dela.
      incluir(noTerminal(a.titulo || 'Conversa retomada', a.pasta || info.pasta || PASTA_PADRAO, meioDaTela(), { retomar: a.sessionId }));
    }
  };
  useEffect(() => {
    const h = (ev) => { if (ev.detail?.espaco === id) fazer.current(ev.detail); };
    window.addEventListener('kc:acao', h);
    const guardados = pedidosGuardados.get(id) || [];
    pedidosGuardados.delete(id);
    const t = guardados.length && setTimeout(() => guardados.forEach((a) => fazer.current(a)), 300); // o canvas acabou de montar
    return () => { clearTimeout(t); window.removeEventListener('kc:acao', h); };
  }, [id]);

  return (
    <EspacoContexto.Provider value={contexto}>
    <AcoesContexto.Provider value={acoes}>
      <div className={`espaco ${pilha ? 'empilhado' : ''}`}>
        <div className="barra">
          <span className="nome-espaco">{info.nome}</span>
          {info.servico && <BotaoServico id={id} nome={info.servico} ativo={ativo} />}
          <button className="primario" onClick={abrirSessao} title={`Nova conversa em ${pasta} (Ctrl+Shift+N)`}><Icone nome="mais" />Nova conversa</button>
          <span className="caixa-pasta">
            <button className={verPasta ? 'aberto' : ''} aria-expanded={verPasta} aria-label="Pasta da nova conversa" title={`Pasta da nova conversa: ${pasta}`} onClick={() => setVerPasta(!verPasta)}><Icone nome="pasta" /></button>
            {verPasta && <input className="pasta" autoFocus value={pasta} aria-label="Pasta da nova conversa" onChange={(e) => setPasta(e.target.value)} onBlur={() => setVerPasta(false)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setVerPasta(false); }} />}
          </span>
          <div className="apps" ref={menuApps}>
            <button className={apps ? 'aberto' : ''} onClick={async () => setApps(apps ? null : await api.appsLer())}><Icone nome="apps" />Apps</button>
            {apps && (
              <div className="menu-apps">
                {apps.map((a, i) => (
                  <button key={`${i}:${a.nome}`} className="app" title={a.url || a.comando || a.caminho || a.nome} onClick={() => usarApp(a, i)}>
                    <span className="icone-app">{iconeDoApp(a)}</span>
                    <span className="nome-app">{a.nome}</span>
                  </button>
                ))}
                <button className="app editar" title="Abre o apps.json para adicionar ou tirar apps" onClick={() => usarApp({ tipo: 'editar' })}>
                  <span className="icone-app"><Icone nome="ajustes" tamanho={20} /></span>
                  <span className="nome-app">Editar apps</span>
                </button>
              </div>
            )}
          </div>
          <button onClick={() => setPedindo({ tipo: 'nota', texto: '' })} title="Nota nova, no Inbox do vault"><Icone nome="nota" />Nota</button>
          <button title="Pôr vídeo, imagem ou áudio no canvas (ou arraste o arquivo para cá)" onClick={async () => porMidias(await api.midiaEscolher(info.pasta || pasta))}><Icone nome="video" />Vídeo</button>
          <select
            className="modelos"
            value=""
            onChange={(e) => e.target.value && setPedindo({ tipo: e.target.value, texto: '' })}
            title="Modelos: um pedido pronto para começar um trabalho comum"
          >
            <option value="">Modelos</option>
            {Object.entries(MODELOS).map(([k, m]) => <option key={k} value={k}>{m.rotulo}</option>)}
          </select>
          {pedindo && (
            <input
              className="pedido"
              autoFocus
              value={pedindo.texto}
              placeholder={pedindo.tipo === 'nota' ? 'Título da nota (vai para o Inbox)' : MODELOS[pedindo.tipo].pergunta}
              onChange={(e) => setPedindo({ ...pedindo, texto: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmarPedido(); if (e.key === 'Escape') setPedindo(null); }}
              onBlur={() => { if (!pedindo.texto.trim()) setPedindo(null); }}
            />
          )}
          <ListaBlocos espaco={id} blocos={blocos} />
          <button className={`lado-a-lado ${pilha ? 'aberto' : ''}`} aria-pressed={Boolean(pilha)} disabled={!pilha && terminaisAbertos.length < 2} onClick={pilha ? desempilhar : empilhar} title={pilha ? 'Devolver cada conversa ao lugar dela (Ctrl+Shift+L)' : 'Pôr as conversas lado a lado (Ctrl+Shift+L). Com Ctrl+clique você escolhe quais.'}><Icone nome="lado" /><span className="rotulo">{pilha ? 'Desempilhar' : 'Lado a lado'}</span></button>
          <button className="discreto" disabled={Boolean(pilha)} onClick={arrumarTudo} title="Volta tudo para o lugar, inclusive o que você moveu. O que está fixado fica."><Icone nome="arrumar" /><span className="so-leitor">Arrumar</span></button>
          <button className="discreto" onClick={limparConcluidos} title="Tira do canvas os vídeos aprovados e os subagentes que terminaram"><Icone nome="limpar" /><span className="so-leitor">Limpar</span></button>
        </div>
        <div ref={area} className="area" onDragOver={(e) => { if (e.dataTransfer.types.includes(TIPO_ARRASTO_TAREFA) || e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={soltar}>
          <ReactFlow
            nodes={nos}
            edges={arestas}
            nodeTypes={tiposDeNo}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodesDelete={onNodesDelete}
            onNodeDragStart={() => { arrastando.current = true; }}
            onNodeDragStop={soltou}
            deleteKeyCode={null}
            minZoom={0.2}
            maxZoom={1.5}
            defaultViewport={visao.current}
            fitView={espacoNovo}
            fitViewOptions={{ nodes: nos.filter((n) => ['terminal', 'olho', 'midia'].includes(n.type)).slice(0, 3).map((n) => ({ id: n.id })), maxZoom: 1, padding: 0.06 }}
            nodesDraggable={!pilha}
            onMoveStart={(e) => { if (e && focado) setFocado(null); }}
            onMoveEnd={(_e, v) => {
              if (pilhaRef.current) return;
              visao.current = v;
              api.espacosGravar(id, { ...info, ...salvarLayout(nosRef.current, arestas, v) });
            }}
            proOptions={{ hideAttribution: true }}
            colorMode={modo}
          >
            <Background gap={24} color="var(--color-border)" />
            <Controls orientation="horizontal" position="bottom-right" showInteractive={false} />
            {/* Só com muitos blocos: em poucos, ele cobria os botões do que está no canto. */}
            {nos.length > 9 && <MiniMap position="bottom-left" pannable zoomable nodeColor={(n) => ({ terminal: '#a79fae', midia: '#e0476f', olho: '#e0476f' }[n.type] || '#57495f')} />}
          </ReactFlow>
        </div>
      </div>
    </AcoesContexto.Provider>
    </EspacoContexto.Provider>
  );
}
