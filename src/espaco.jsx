// Um espaço de trabalho: o canvas de um projeto (terminais, subagentes, navegador, nota, tarefas) e o layout dele.
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap, applyNodeChanges, applyEdgeChanges, useReactFlow,
} from '@xyflow/react';
import {
  api, tiposDeNo, noTerminal, noNota, noTarefa, noGit, NO_NAVEGADOR, EspacoContexto, ModoContexto,
  PASTA_PADRAO, ALTURA_TERM, LARGURA_TERM, LARGURA_AG, ALTURA_AG,
} from './blocos.jsx';

export const TIPO_ARRASTO_TAREFA = 'application/x-katarina-tarefa';

// ---------- Layout salvo ----------
// Terminais (título, pasta), nota, tarefas e navegador com posição e tamanho; ligações entre eles; visão.
// Ao reabrir, cada terminal volta com uma sessão nova do claude.

function salvarLayout(nos, arestas, visao) {
  const caixa = (n) => ({ id: n.id, type: n.type, x: n.position.x, y: n.position.y, width: n.width, height: n.height });
  const salvos = [];
  for (const n of nos) {
    // sessionId: ao reabrir, o terminal retoma a mesma conversa (claude --resume).
    if (n.type === 'terminal') {
      salvos.push({ ...caixa(n), titulo: n.data.titulo, cwd: n.data.cwd, comando: n.data.comando, sessionId: n.data.sessao?.sessionId || n.data.retomar });
    }
    else if (n.type === 'nota') salvos.push({ ...caixa(n), caminho: n.data.caminho });
    else if (n.type === 'tarefa') salvos.push({ ...caixa(n), tarefa: n.data });
    else if (n.type === 'git') salvos.push({ ...caixa(n), pasta: n.data.pasta });
    else if (n.type === 'navegador') salvos.push(caixa(n));
  }
  const ids = new Set(salvos.map((n) => n.id));
  const ligacoes = arestas
    .filter((a) => ids.has(a.source) && ids.has(a.target) && /sessao|tarefa|git/.test(a.className || ''))
    .map(({ id, source, sourceHandle, target, targetHandle, className, type }) => ({ id, source, sourceHandle, target, targetHandle, className, type }));
  return { nos: salvos, arestas: ligacoes, visao };
}

function restaurarNos(salvos) {
  return salvos.map((s) => {
    const extra = { id: s.id, width: s.width, height: s.height };
    const pos = { x: s.x, y: s.y };
    if (s.type === 'terminal') {
      // Terminal de app (PowerShell, CMD…) reabre com o mesmo comando; só a sessão do claude retoma a conversa.
      const claude = (s.comando ?? 'claude') === 'claude';
      return noTerminal(s.titulo, s.cwd, pos, { ...extra, comando: s.comando, retomar: claude ? s.sessionId : undefined });
    }
    if (s.type === 'nota') return noNota(s.caminho, pos, extra);
    if (s.type === 'tarefa') return noTarefa(s.tarefa, pos, extra);
    if (s.type === 'git') return noGit(s.pasta, pos, extra);
    return { ...NO_NAVEGADOR, position: pos, width: s.width, height: s.height };
  });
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
      <button className="botao-servico" disabled={ocupado} onClick={alternar}>{rodando ? `■ Parar ${nome}` : `▶ Iniciar ${nome}`}</button>
      {rodando && <button className="abrir-servico" title="Abrir no navegador do espaço" onClick={() => api.servicoAbrir(id)}>🌐</button>}
      {rodando && (st.auxiliares || []).map((a) => (
        <button
          key={a.nome}
          className={`auxiliar ${a.ativo ? 'ativo' : 'fora'}`}
          disabled={a.ativo}
          title={a.ativo ? `${a.nome} no ar${a.doCanvas ? ' (aberto pelo canvas: o Parar fecha)' : ' (aberto fora do canvas: o Parar não fecha)'}` : `${a.nome} fora do ar: clique para subir`}
          onClick={() => api.servicoAuxiliares(id)}
        >{a.ativo ? '✓' : '✗'} {a.nome}</button>
      ))}
      <small className="estado-servico">{ROTULO_SERVICO[estado] || estado}{estado === 'erro' && detalhe ? `: ${detalhe}` : ''}</small>
    </span>
  );
}

export function Espaco({ id, info, salvo, ativo, aoMudarTerminais }) {
  const [nos, setNos] = useState(() => (salvo?.nos?.length ? restaurarNos(salvo.nos) : nosNovos(info)));
  const [arestas, setArestas] = useState(() => salvo?.arestas || []);
  const [pasta, setPasta] = useState(info.pasta || PASTA_PADRAO);
  const visao = useRef(salvo?.visao || { x: 0, y: 0, zoom: 1 });
  const timersNavegador = useRef(new Map());
  const { screenToFlowPosition, fitView } = useReactFlow();
  const modo = useContext(ModoContexto);
  const nosRef = useRef(nos);
  nosRef.current = nos;
  const ativoRef = useRef(ativo);
  ativoRef.current = ativo;

  // Salva o layout meio segundo depois da última mudança.
  useEffect(() => {
    const espera = setTimeout(() => api.espacosGravar(id, { ...info, ...salvarLayout(nos, arestas, visao.current) }), 500);
    return () => clearTimeout(espera);
  }, [nos, arestas]);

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
          id: `e:${idNo}`, source: idTerm, sourceHandle: 'direita', target: idNo, animated: true, className: 'ligacao rodando',
        }]));
      }),
      api.aoInfoAgente((idTerm, idAg, info2) => mudarDados(`ag:${idTerm}:${idAg}`, () => info2)),
      api.aoEventoAgente((idTerm, idAg, ev) =>
        mudarDados(`ag:${idTerm}:${idAg}`, (d) => ({ eventos: [...d.eventos, ev].slice(-200) }))),
      api.aoStatusAgente((idTerm, idAg, status) => {
        const idNo = `ag:${idTerm}:${idAg}`;
        mudarDados(idNo, () => ({ status }));
        setArestas((as) => as.map((a) => (a.target === idNo ? { ...a, animated: status === 'rodando', className: `ligacao ${status}` } : a)));
      }),
      // Quem usa o navegador ganha uma seta até ele, animada enquanto usa (some a animação após 8s parado).
      api.aoUsoNavegador((idTerm, idAg) => {
        const origem = idAg ? `ag:${idTerm}:${idAg}` : idTerm;
        if (!meu(origem)) return;
        const idAresta = `nav:${origem}`;
        setArestas((as) => [...as.filter((a) => a.id !== idAresta),
          { id: idAresta, source: origem, sourceHandle: 'direita', target: 'navegador', animated: true, className: 'ligacao navegando' }]);
        clearTimeout(timersNavegador.current.get(idAresta));
        timersNavegador.current.set(idAresta, setTimeout(() => {
          setArestas((as) => as.map((a) => (a.id === idAresta ? { ...a, animated: false, className: 'ligacao navegou' } : a)));
        }, 8000));
      }),
    ];
    return () => desligar.forEach((f) => f());
  }, []);

  const onNodesChange = useCallback((mud) => setNos((ns) => applyNodeChanges(mud, ns)), []);
  const onEdgesChange = useCallback((mud) => setArestas((as) => applyEdgeChanges(mud, as)), []);
  const onNodesDelete = useCallback((apagados) => {
    const ids = new Set(apagados.map((n) => n.id));
    // Fechar um terminal tira também os subagentes dele.
    setNos((ns) => ns.filter((n) => !ids.has(n.data?.pai)));
  }, []);

  const abrirSessao = () => {
    const nome = pasta.split(/[\\/]/).filter(Boolean).pop() || 'sessão';
    setNos((ns) => [...ns, noTerminal(nome, pasta, { x: 40, y: abaixoDeTudo() + 60 })]);
  };

  // Sem o bloco do navegador no canvas, o Chrome do espaço não transmite a tela (e pode hibernar).
  const temNavegador = nos.some((n) => n.type === 'navegador');
  useEffect(() => { api.navBloco(id, temNavegador); }, [temNavegador]);

  const mostrarNavegador = () => {
    if (nosRef.current.some((n) => n.type === 'navegador')) fitView({ nodes: [{ id: NO_NAVEGADOR.id }], duration: 400, maxZoom: 1 });
    else setNos((ns) => [...ns, { ...NO_NAVEGADOR, position: meioDaTela() }]);
  };

  // Apps: a lista vem do apps.json (lido a cada abertura do menu, para pegar o que foi adicionado).
  const [apps, setApps] = useState(null); // null = menu fechado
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
    else if (a.tipo === 'terminal') setNos((ns) => [...ns, noTerminal(a.nome, a.pasta || pasta, meioDaTela(), { comando: a.comando || '' })]);
    else if (a.tipo === 'nota') setPedindo({ tipo: 'nota', texto: '' });
    else if (a.tipo === 'git') setNos((ns) => [...ns, noGit(info.pasta || pasta, meioDaTela())]);
    else if (a.tipo === 'site' && a.url) { mostrarNavegador(); api.navNovaAba(id, a.url); }
    else if (a.tipo === 'programa') api.appsPrograma(indice);
    else if (a.tipo === 'editar') api.appsEditar();
  };

  const limparConcluidos = () =>setNos((ns) => ns.filter((n) => !(n.type === 'agente' && n.data.status === 'concluido')));

  // Tarefa arrastada da barra lateral (ou escolhida no Ctrl+K): bloco da tarefa e, abaixo, uma sessão da
  // Katarina com a tarefa como primeiro pedido, ligada a ela.
  const soltar = (ev) => {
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
      setNos((ns) => [...ns, noNota(caminho, meioDaTela())]);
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
    setArestas((as) => [...as, {
      id: `t:${bloco.id}:${sessao.id}`, source: bloco.id, sourceHandle: 'baixo', target: sessao.id, targetHandle: 'cima',
      className: 'ligacao tarefa', type: 'smoothstep',
    }]);
  };

  // Ações vindas de fora do espaço (atalhos, Ctrl+K, notificação), por evento da janela com o id do espaço.
  const fazer = useRef(null);
  fazer.current = (a) => {
    if (a.tipo === 'nova-sessao') abrirSessao();
    else if (a.tipo === 'focar') {
      fitView({ nodes: [{ id: a.no }], duration: 400, maxZoom: 1 });
      setTimeout(() => window.dispatchEvent(new CustomEvent('kc:focar-terminal', { detail: a.no })), 450);
    } else if (a.tipo === 'nota') setNos((ns) => [...ns, noNota(a.caminho, meioDaTela())]);
    else if (a.tipo === 'tarefa') criarTarefa(a.tarefa, meioDaTela());
    else if (a.tipo === 'retomar') {
      // Conversa antiga achada no Ctrl+K: um terminal que retoma ela (claude --resume) na pasta dela.
      setNos((ns) => [...ns, noTerminal(a.titulo || 'Conversa retomada', a.pasta || info.pasta || PASTA_PADRAO, meioDaTela(), { retomar: a.sessionId })]);
    }
  };
  useEffect(() => {
    const h = (ev) => { if (ev.detail?.espaco === id) fazer.current(ev.detail); };
    window.addEventListener('kc:acao', h);
    return () => window.removeEventListener('kc:acao', h);
  }, [id]);

  return (
    <EspacoContexto.Provider value={{ ativo, id }}>
      <div className="espaco">
        <div className="barra">
          <span className="nome-espaco">{info.nome}</span>
          {info.servico && <BotaoServico id={id} nome={info.servico} ativo={ativo} />}
          <input className="pasta" value={pasta} onChange={(e) => setPasta(e.target.value)} title="Pasta da nova sessão" />
          <button className="primario" onClick={abrirSessao} title="Nova sessão (Ctrl+Shift+N)">+ Sessão</button>
          <div className="apps" ref={menuApps}>
            <button className={apps ? 'aberto' : ''} onClick={async () => setApps(apps ? null : await api.appsLer())}>Apps ▾</button>
            {apps && (
              <div className="menu-apps">
                {apps.map((a, i) => (
                  <button key={`${i}:${a.nome}`} className="app" title={a.url || a.comando || a.caminho || a.nome} onClick={() => usarApp(a, i)}>
                    <span className="icone-app">{a.icone || '◆'}</span>
                    <span className="nome-app">{a.nome}</span>
                  </button>
                ))}
                <button className="app editar" title="Abre o apps.json para adicionar ou tirar apps" onClick={() => usarApp({ tipo: 'editar' })}>
                  <span className="icone-app">⚙</span>
                  <span className="nome-app">Editar apps</span>
                </button>
              </div>
            )}
          </div>
          <button onClick={() => setPedindo({ tipo: 'nota', texto: '' })}>+ Nota</button>
          <select
            className="modelos"
            value=""
            onChange={(e) => e.target.value && setPedindo({ tipo: e.target.value, texto: '' })}
            title="Modelos: um pedido pronto para começar um trabalho comum"
          >
            <option value="">Modelos…</option>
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
          <button className="discreto" onClick={limparConcluidos} title="Tira do canvas os subagentes concluídos">Limpar concluídos</button>
        </div>
        <div ref={area} className="area" onDragOver={(e) => { if (e.dataTransfer.types.includes(TIPO_ARRASTO_TAREFA)) e.preventDefault(); }} onDrop={soltar}>
          <ReactFlow
            nodes={nos}
            edges={arestas}
            nodeTypes={tiposDeNo}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodesDelete={onNodesDelete}
            deleteKeyCode={null}
            minZoom={0.2}
            maxZoom={1.5}
            defaultViewport={visao.current}
            onMoveEnd={(_e, v) => {
              visao.current = v;
              api.espacosGravar(id, { ...info, ...salvarLayout(nosRef.current, arestas, v) });
            }}
            proOptions={{ hideAttribution: true }}
            colorMode={modo}
          >
            <Background gap={24} color="var(--color-border-emphasized)" />
            <Controls />
            <MiniMap pannable zoomable nodeColor={(n) => ({ terminal: '#c792ea', nota: '#c3e88d', tarefa: '#ffcb6b' }[n.type] || '#82aaff')} />
          </ReactFlow>
        </div>
      </div>
    </EspacoContexto.Provider>
  );
}
