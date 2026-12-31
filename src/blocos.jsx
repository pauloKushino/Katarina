// Os blocos do canvas: terminal (interativo), subagente (ao vivo), navegador, nota do vault e tarefa.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, useReactFlow } from '@xyflow/react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, novoId, AcoesContexto, PRIORIDADE } from './base.js';
import { Conversa } from './conversa.jsx';
import { BlocoMidia } from './midia.jsx';
import { BlocoOlho } from './olho.jsx';
import { BotoesBloco } from './navegar.jsx';
import { Icone } from './icones.jsx';
import '@xyflow/react/dist/style.css';
import '@xterm/xterm/css/xterm.css';

export const PASTA_PADRAO = 'C:\\Users\\User\\Katarina';
export const LARGURA_TERM = 760;
export const ALTURA_TERM = 480;
// A conversa com a Katarina é um chat em pé; os outros terminais seguem deitados.
export const LARGURA_CHAT = 460;
export const ALTURA_CHAT = 740;
export const LARGURA_AG = 380;
export const ALTURA_AG = 240;

export { api, novoId };

// Cada espaço de trabalho fica montado (as sessões seguem rodando) mesmo escondido; os blocos leem daqui
// se o espaço deles é o que está na tela.
export const EspacoContexto = createContext({ ativo: true });

// Modo de cor já resolvido ('light' ou 'dark'), para o React Flow acompanhar o tema do Astryx.
export const ModoContexto = createContext('dark');

// Custo e tokens de uma sessão (vêm da barra de status do Claude Code, via status.js).
export const formatarCusto = (v) => (v == null ? '' : `$${v < 10 ? v.toFixed(2) : v.toFixed(1)}`);
const milhares = (n) => (n == null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const resumirUso = (u) => [formatarCusto(u.custo), u.contexto != null ? `${milhares(u.contexto)} ctx` : ''].filter(Boolean).join(' · ');
const descreverUso = (u) => [
  `custo da sessão: ${formatarCusto(u.custo) || '?'}`,
  `tokens: ${milhares(u.entrada)} de entrada, ${milhares(u.saida)} de saída`,
  `contexto: ${milhares(u.contexto)} de ${milhares(u.limite)}${u.limite ? ` (${Math.round((100 * (u.contexto || 0)) / u.limite)}%)` : ''}`,
].join('\n');

// ---------- Bloco de terminal ----------

// O React Flow encolhe/aumenta o bloco com transform (zoom do canvas) e o xterm acha a célula sob o mouse
// dividindo a distância na tela pelo tamanho da letra sem escala: com zoom abaixo de 100% a seleção caía
// linhas acima do cursor. Aqui a posição do evento é desescalada antes da conta (seleção, links e mouse
// repassado a programas). Usa o serviço interno do xterm 6 (_core._mouseService); sem ele, não faz nada.
function corrigirZoomDoMouse(term) {
  const servico = term._core?._mouseService;
  if (!servico?.getCoords || !servico.getMouseReportCoords) return;
  const desescalar = (ev, el) => {
    const r = el.getBoundingClientRect();
    const escala = el.offsetWidth ? r.width / el.offsetWidth : 1;
    if (!escala || Math.abs(escala - 1) < 0.001) return ev;
    return { clientX: r.left + (ev.clientX - r.left) / escala, clientY: r.top + (ev.clientY - r.top) / escala };
  };
  const getCoords = servico.getCoords.bind(servico);
  const getMouseReportCoords = servico.getMouseReportCoords.bind(servico);
  servico.getCoords = (ev, el, ...resto) => getCoords(desescalar(ev, el), el, ...resto);
  servico.getMouseReportCoords = (ev, el) => getMouseReportCoords(desescalar(ev, el), el);
}

function BlocoTerminal({ id, data, selected }) {
  const caixa = useRef(null);
  const { deleteElements } = useReactFlow();
  const { ativo, id: espaco } = useContext(EspacoContexto);
  const [verArquivos, setVerArquivos] = useState(false);
  // Sessão da Katarina: chat na frente e o terminal rodando atrás. Os outros terminais não têm chat.
  const temChat = data.comando === 'claude';
  const [verTerminal, setVerTerminal] = useState(!temChat);
  const verTerminalRef = useRef(verTerminal);
  verTerminalRef.current = verTerminal;
  const campo = useRef(null);
  const termRef = useRef(null);
  const { mostrar } = useContext(AcoesContexto);
  const focarBloco = () => (verTerminalRef.current ? termRef.current : campo.current)?.focus();
  const trocarVista = (ver) => { setVerTerminal(ver); setTimeout(focarBloco, 80); };

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: '#0c090e', foreground: '#ece9ee', cursor: '#e0476f', selectionBackground: '#5a1230' },
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(caixa.current);
    try { fit.fit(); } catch {}
    corrigirZoomDoMouse(term);

    // Ctrl+C com texto selecionado copia; sem seleção vai para o terminal (interromper). Ctrl+V cola.
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown' || !ev.ctrlKey) return true;
      const k = ev.key.toLowerCase();
      if (k === 'c' && term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      if (k === 'v') return false;
      return true;
    });

    const parar = api.aoReceberDados(id, (d) => term.write(d));
    term.onData((d) => api.escrever(id, d));
    api.criarTerminal({
      id, espaco, cwd: data.cwd, cols: term.cols, rows: term.rows,
      comando: data.comando, promptInicial: data.promptInicial, retomar: data.retomar, agente: data.agente,
    });

    const obs = new ResizeObserver(() => {
      try {
        fit.fit();
        api.redimensionar(id, term.cols, term.rows);
      } catch {}
    });
    obs.observe(caixa.current);
    // Só pega o teclado quando foi o usuário que abriu, no espaço que está na tela (uma sessão aberta pela
    // Katarina, ou num espaço escondido, não pode desviar o que ele está digitando em outro terminal).
    if (ativo && !data.semFoco) setTimeout(focarBloco, 50);
    // Atalho "próxima sessão esperando" e clique na notificação: o espaço centraliza o bloco e pede o foco.
    const focar = (ev) => { if (ev.detail === id) focarBloco(); };
    window.addEventListener('kc:focar-terminal', focar);
    // Resposta pelo celular: a API do canvas lê o fim da tela deste terminal (texto puro, sem cores).
    const pararTela = api.aoPedirTela((pedido, idTerm, n) => {
      if (idTerm !== id) return;
      const b = term.buffer.active;
      // O fim do texto, não o da tela: num bloco alto, uma conversa curta fica toda no começo.
      let fim = b.baseY + term.rows;
      while (fim > 0 && !b.getLine(fim - 1)?.translateToString(true).trim()) fim--;
      const linhas = [];
      for (let i = Math.max(0, fim - n); i < fim; i++) linhas.push(b.getLine(i)?.translateToString(true) ?? '');
      api.devolverTela(pedido, linhas);
    });

    return () => {
      pararTela();
      window.removeEventListener('kc:focar-terminal', focar);
      obs.disconnect();
      parar();
      term.dispose();
      api.matar(id);
    };
  }, []);

  const s = data.sessao;
  const status = data.encerrado ? 'encerrado' : s ? (s.status === 'busy' ? 'trabalhando' : 'ociosa') : data.comando === 'claude' ? 'abrindo' : 'terminal';
  const aviso = data.aviso?.tipo; // 'permissao' | 'vez' | undefined
  const textoAviso = aviso === 'permissao' ? 'precisa de você' : aviso === 'vez' ? 'sua vez' : status;
  return (
    <div className={`bloco terminal ${selected ? 'selecionado' : ''} ${aviso ? `esperando-${aviso}` : ''}`}>
      <NodeResizer minWidth={420} minHeight={240} isVisible={selected} color="#e0476f" />
      <div className="cabecalho">
        <span className={`ponto ${aviso ? `aviso-${aviso}` : status}`} />
        <strong>{data.titulo}</strong>
        <span className="sub" title={data.cwd}>{verTerminal ? s?.nome || data.cwd : ''}</span>
        {verTerminal && data.uso && <span className="uso" title={descreverUso(data.uso)}>{resumirUso(data.uso)}</span>}
        {data.arquivos?.length > 0 && (
          <button className="arquivos nodrag" title="Arquivos que esta sessão criou ou editou" onClick={() => setVerArquivos((v) => !v)}>
            <Icone nome="lapis" tamanho={12} /> {data.arquivos.length}
          </button>
        )}
        <span className="sub direita" title={[data.aviso?.mensagem, data.uso && descreverUso(data.uso)].filter(Boolean).join('\n')}>{textoAviso}</span>
        {temChat && <button className="link nodrag so-icone" title={verTerminal ? 'Ver conversa' : 'Ver terminal'} onClick={() => trocarVista(!verTerminal)}><Icone nome={verTerminal ? 'conversa' : 'terminal'} /><span className="so-leitor">{verTerminal ? 'Ver conversa' : 'Ver terminal'}</span></button>}
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Fechar sessão" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      {verArquivos && data.arquivos?.length > 0 && (
        <div className="lista-arquivos nodrag nowheel">
          {data.arquivos.map((a) => (
            <button key={a} title={`Abrir no VS Code: ${a}`} onClick={() => api.abrirArquivo(a)}>
              <span>{a.split(/[\\/]/).pop()}</span> <small>{a}</small>
            </button>
          ))}
        </div>
      )}
      {/* O terminal nunca sai da página: o chat lê a tela dele (permissões) e ele precisa de um tamanho de verdade. */}
      <div className="corpo-sessao">
        <div className={`corpo-terminal nodrag nowheel nopan ${verTerminal ? '' : 'atras'}`} ref={caixa} />
        {temChat && !verTerminal && <Conversa id={id} data={data} campo={campo} aoVerTerminal={() => trocarVista(true)} aoMostrar={(c) => mostrar(c, id)} />}
      </div>
      {/* direita: subagentes e navegador; baixo/cima: sessão que abriu outra sessão */}
      <Handle type="source" position={Position.Right} id="direita" />
      <Handle type="source" position={Position.Bottom} id="baixo" />
      <Handle type="target" position={Position.Top} id="cima" />
    </div>
  );
}

// ---------- Bloco de subagente ----------

function BlocoAgente({ id, data, selected }) {
  const lista = useRef(null);
  const { deleteElements } = useReactFlow();
  useEffect(() => {
    const el = lista.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data.eventos.length]);

  return (
    <div className={`bloco agente ${data.status} ${selected ? 'selecionado' : ''}`}>
      <NodeResizer minWidth={260} minHeight={140} isVisible={selected} color="#e0476f" />
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} id="direita" />
      <div className="cabecalho">
        <span className={`ponto ${data.status}`} />
        <strong>{data.tipo}</strong>
        <span className="sub direita">{{ concluido: 'concluído', encerrado: 'sessão encerrada' }[data.status] || 'rodando'}</span>
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Tirar do canvas" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      {data.titulo && <div className="titulo-agente">{data.titulo}</div>}
      <div className="eventos nodrag nowheel" ref={lista}>
        {data.eventos.length === 0 && <div className="evento vazio">começando…</div>}
        {data.eventos.map((e, i) => (
          <div key={i} className={`evento ${e.tipo}`}>{e.texto}</div>
        ))}
      </div>
    </div>
  );
}

// ---------- Bloco do navegador ----------

const TECLAS_ESPECIAIS = new Set([
  'Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
]);
const BOTOES = ['left', 'middle', 'right'];

function BlocoNavegador({ id: idNo, data, selected }) {
  const img = useRef(null);
  const tela = useRef(null);
  const { deleteElements } = useReactFlow();
  const campoEndereco = useRef(null);
  // Cada espaço tem o seu Chrome: o bloco só conversa com o do próprio espaço e ignora os avisos dos outros.
  const { ativo, id: espaco } = useContext(EspacoContexto);
  const nav = useMemo(() => ({
    atual: () => api.navAtual(espaco),
    aba: (id) => api.navAba(espaco, id),
    novaAba: () => api.navNovaAba(espaco),
    responderDialogo: (aceitar, texto) => api.navResponderDialogo(espaco, aceitar, texto),
    fecharAba: (id) => api.navFecharAba(espaco, id),
    ir: (url) => api.navIr(espaco, url),
    voltar: () => api.navVoltar(espaco),
    recarregar: () => api.navRecarregar(espaco),
    login: (url) => api.navLogin(espaco, url),
    tamanho: (l, a) => api.navTamanho(espaco, l, a),
    mouse: (ev) => api.navMouse(espaco, ev),
    roda: (ev) => api.navRoda(espaco, ev),
    texto: (t) => api.navTexto(espaco, t),
    copiar: () => api.navCopiar(espaco),
    atalho: (ev) => api.navAtalho(espaco, ev),
    tecla: (ev) => api.navTecla(espaco, ev),
  }), [espaco]);
  const doMeu = (fn) => (esp, ...args) => { if (esp === espaco) fn(...args); };
  const ativoRef = useRef(ativo);
  ativoRef.current = ativo;
  const ultimoMovimento = useRef(0);
  const [estado, setEstado] = useState('iniciando');
  const [abas, setAbas] = useState([]);
  const [atual, setAtual] = useState(null);
  const [temQuadro, setTemQuadro] = useState(false);
  const [endereco, setEndereco] = useState('');
  const [editando, setEditando] = useState(false);
  const [dialogo, setDialogo] = useState(null); // caixa alert/confirm/prompt da página, esperando resposta
  const [textoDialogo, setTextoDialogo] = useState('');

  useEffect(() => {
    const desligar = [
      api.aoDialogoNav(doMeu((d) => { setDialogo(d); setTextoDialogo(d?.padrao || ''); })),
      api.aoEstadoNav(doMeu(setEstado)),
      api.aoAbasNav(doMeu(setAbas)),
      api.aoAbaAtualNav(doMeu((id) => { setAtual(id); setTemQuadro(false); })),
      // Os quadros vão direto para a <img>, sem passar pelo estado do React (são muitos por segundo).
      api.aoQuadroNav(doMeu((dados) => {
        if (!ativoRef.current) return;
        if (img.current) img.current.src = `data:image/jpeg;base64,${dados}`;
        setTemQuadro(true);
      })),
    ];
    // Bloco montado depois de o navegador já estar pronto: pega o estado atual (os avisos só vêm nas mudanças).
    nav.atual().then((a) => {
      setEstado(a.estado);
      setAbas(a.abas);
      setAtual(a.atual);
    });
    return () => desligar.forEach((f) => f());
  }, []);

  // A janela do Chrome segue a proporção da tela do bloco (sem faixas em volta da página).
  useEffect(() => {
    let espera;
    const obs = new ResizeObserver(() => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        const el = tela.current;
        if (el) nav.tamanho(el.clientWidth, el.clientHeight);
      }, 300);
    });
    obs.observe(tela.current);
    return () => { clearTimeout(espera); obs.disconnect(); };
  }, []);

  const abaAtual = abas.find((a) => a.id === atual);
  useEffect(() => { if (!editando) setEndereco(abaAtual?.url || ''); }, [abaAtual?.url, editando]);

  // Posição do mouse como fração da área da imagem (a <img> usa object-fit: contain).
  const fracao = (ev) => {
    const el = img.current;
    if (!el?.naturalWidth) return null;
    const r = el.getBoundingClientRect();
    const prop = el.naturalWidth / el.naturalHeight;
    let w = r.width, h = r.height;
    if (w / h > prop) w = h * prop; else h = w / prop;
    const fx = (ev.clientX - (r.left + (r.width - w) / 2)) / w;
    const fy = (ev.clientY - (r.top + (r.height - h) / 2)) / h;
    return fx < 0 || fx > 1 || fy < 0 || fy > 1 ? null : { fx, fy };
  };

  const mouse = (tipo) => (ev) => {
    const f = fracao(ev);
    if (!f) return;
    if (tipo === 'mouseMoved') {
      const agora = performance.now();
      if (agora - ultimoMovimento.current < 33) return;
      ultimoMovimento.current = agora;
    } else {
      ev.currentTarget.focus();
      ev.preventDefault();
    }
    nav.mouse({ tipo, ...f, botao: tipo === 'mouseMoved' ? 'none' : BOTOES[ev.button], botoes: ev.buttons, cliques: tipo === 'mouseMoved' ? 0 : ev.detail || 1 });
  };

  const tecla = (ev) => {
    const k = ev.key.toLowerCase();
    if (ev.ctrlKey && k === 'v') {
      ev.preventDefault();
      navigator.clipboard.readText().then((t) => t && nav.texto(t));
      return;
    }
    if (ev.ctrlKey && (k === 'c' || k === 'x')) {
      ev.preventDefault();
      // Copia para a área de transferência do Windows (a do Chrome sem janela não é a mesma).
      nav.copiar().then((t) => {
        if (t) navigator.clipboard.writeText(t);
        if (t && k === 'x') nav.atalho({ key: ev.key, code: ev.code, keyCode: ev.keyCode, modificadores: 2, comando: 'delete' });
      });
      return;
    }
    const comando = ev.ctrlKey && ({ a: 'selectAll', z: ev.shiftKey ? 'redo' : 'undo', y: 'redo' })[k];
    if (comando) {
      ev.preventDefault();
      nav.atalho({ key: ev.key, code: ev.code, keyCode: ev.keyCode, modificadores: 2 | (ev.shiftKey ? 8 : 0), comando });
      return;
    }
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      nav.texto(ev.key);
    } else if (TECLAS_ESPECIAIS.has(ev.key)) {
      ev.preventDefault();
      const modificadores = (ev.altKey ? 1 : 0) | (ev.ctrlKey ? 2 : 0) | (ev.metaKey ? 4 : 0) | (ev.shiftKey ? 8 : 0);
      nav.tecla({ key: ev.key, code: ev.code, keyCode: ev.keyCode, modificadores });
    }
  };

  return (
    <div className={`bloco navegador ${selected ? 'selecionado' : ''}`}>
      <NodeResizer minWidth={420} minHeight={300} isVisible={selected} color="#e0476f" />
      <Handle type="target" position={Position.Left} />
      <div className="cabecalho">
        <span className={`ponto ${estado === 'ok' ? 'ociosa' : 'encerrado'}`} />
        <strong>Navegador</strong>
        <div className="abas nodrag">
          {abas.map((a) => (
            <div
              key={a.id}
              className={`aba ${a.id === atual ? 'ativa' : ''}`}
              title={a.url}
              onClick={() => nav.aba(a.id)}
              onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); nav.fecharAba(a.id); } }}
            >
              <span className="titulo-aba">{a.url === 'about:blank' ? 'nova aba' : a.titulo || 'nova aba'}</span>
              <button className="fechar-aba" title="Fechar aba" onClick={(e) => { e.stopPropagation(); nav.fecharAba(a.id); }}><Icone nome="fechar" tamanho={10} /></button>
            </div>
          ))}
          <button className="nova-aba" title="Nova aba" onClick={() => { nav.novaAba(); setTimeout(() => campoEndereco.current?.focus(), 300); }}><Icone nome="mais" tamanho={12} /></button>
        </div>
        <span className="direita" />
        <BotoesBloco id={idNo} preso={data.preso} />
        <button className="fechar nodrag" title="Fechar o navegador (abra de novo em Apps)" onClick={() => deleteElements({ nodes: [{ id: idNo }] })}><Icone nome="fechar" /></button>
      </div>
      <div className="barra-nav nodrag">
        <button title="Voltar" onClick={nav.voltar}><Icone nome="esquerda" /></button>
        <button title="Recarregar" onClick={nav.recarregar}><Icone nome="recarregar" /></button>
        <input
          ref={campoEndereco}
          value={endereco}
          onFocus={() => setEditando(true)}
          onBlur={() => setEditando(false)}
          onChange={(e) => setEndereco(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { nav.ir(endereco.trim()); e.currentTarget.blur(); } }}
          placeholder="endereço ou busca"
        />
        <button
          className="entrar"
          title="Abre um Chrome normal com o mesmo perfil para você fazer login (o Google bloqueia login no navegador automatizado). Feche a janela ao terminar."
          onClick={() => nav.login(/^https?:\/\//.test(abaAtual?.url || '') && !abaAtual.url.includes('/signin/rejected') ? abaAtual.url : 'https://accounts.google.com')}
        >
          Entrar
        </button>
      </div>
      <div
        ref={tela}
        className="tela nodrag nowheel nopan"
        tabIndex={0}
        onMouseDown={mouse('mousePressed')}
        onMouseUp={mouse('mouseReleased')}
        onMouseMove={mouse('mouseMoved')}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={(ev) => { const f = fracao(ev); if (f) nav.roda({ ...f, dx: ev.deltaX, dy: ev.deltaY }); }}
        onKeyDown={tecla}
      >
        <img ref={img} alt="" draggable={false} style={{ visibility: temQuadro ? 'visible' : 'hidden' }} />
        {dialogo && (
          <div className="dialogo-pagina" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <div className="msg-dialogo">
              <small>{dialogo.tipo === 'beforeunload' ? 'A página pergunta se pode sair' : 'A página diz'}</small>
              {dialogo.mensagem || '(sem texto)'}
            </div>
            {dialogo.tipo === 'prompt' && <input autoFocus value={textoDialogo} onChange={(e) => setTextoDialogo(e.target.value)} />}
            <div className="botoes-dialogo">
              {dialogo.tipo !== 'alert' && <button onClick={() => nav.responderDialogo(false)}>Cancelar</button>}
              <button className="ok" onClick={() => nav.responderDialogo(true, dialogo.tipo === 'prompt' ? textoDialogo : undefined)}>OK</button>
            </div>
          </div>
        )}
        {estado !== 'ok' && (
          <div className="aviso">
            {estado === 'iniciando' ? 'abrindo o navegador…'
              : estado === 'login' ? 'Faça o login na janela do Chrome que abriu. Quando terminar, feche aquela janela: o navegador volta para cá já logado.'
              : estado === 'hibernando' ? 'Navegador hibernando para economizar memória. Ele volta, com as abas, quando você abrir este projeto ou uma sessão aqui.'
              : estado}
          </div>
        )}
        {estado === 'ok' && !temQuadro && <div className="aviso">aguardando a página…</div>}
      </div>
    </div>
  );
}

// ---------- Bloco de nota do vault ----------
// Markdown renderizado da nota (atualiza sozinho quando a nota muda no vault). [[links]] viram texto destacado.

marked.use({ gfm: true, breaks: false });

function renderizarNota(texto) {
  const corpo = texto.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '');
  const comLinks = corpo.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, alvo, rotulo) => `<span class="wikilink">${rotulo || alvo}</span>`);
  return DOMPurify.sanitize(marked.parse(comLinks));
}

// Editar: o texto cru da nota num campo; gravar só se a nota não mudou no disco desde que a edição começou
// (senão avisa e mostra a versão nova, para não apagar o que a Katarina ou o Obsidian escreveram).
function BlocoNota({ id, data, selected }) {
  const [nota, setNota] = useState(null); // { texto, mtime } | null (não achou) | undefined (carregando)
  const [rascunho, setRascunho] = useState(null); // texto em edição, ou null fora da edição
  const [aviso, setAviso] = useState('');
  // Hora da nota quando a edição começou: é ela que vale na hora de gravar (a nota pode ser relida no meio).
  const mtimeDaEdicao = useRef(0);
  const { deleteElements } = useReactFlow();
  const editandoRef = useRef(false);
  editandoRef.current = rascunho != null;

  useEffect(() => {
    setNota(undefined);
    const ler = () => api.notaLer(data.caminho).then((n) => {
      setNota(n);
      if (editandoRef.current) setAviso('A nota mudou no vault enquanto você editava. Ao gravar, o canvas não vai sobrescrever.');
    });
    ler();
    return api.aoVaultMudou((mudadas) => { if (mudadas.includes(data.caminho)) ler(); });
  }, [data.caminho]);

  const gravar = async () => {
    const r = await api.notaGravar(data.caminho, rascunho, mtimeDaEdicao.current);
    if (r.conflito) { setAviso('Não gravei: a nota mudou no vault. Copie o seu texto, cancele e edite a versão nova.'); return; }
    if (r.erro) { setAviso(`Não gravei: ${r.erro}`); return; }
    setNota({ texto: rascunho, mtime: r.mtime });
    setRascunho(null);
    setAviso('');
  };

  const html = nota === undefined ? '<p class="vazio">carregando…</p>' : nota === null ? '<p class="vazio">nota não encontrada</p>' : renderizarNota(nota.texto);
  return (
    <div className={`bloco nota ${selected ? 'selecionado' : ''} ${rascunho != null ? 'editando' : ''}`}>
      <NodeResizer minWidth={280} minHeight={160} isVisible={selected} color="#e0476f" />
      <Handle type="target" position={Position.Left} id="esquerda" />
      <div className="cabecalho">
        <span className="ponto nota" />
        <strong>{data.caminho.split('/').pop().replace(/\.md$/, '')}</strong>
        {rascunho == null ? (
          <>
            {nota && (
              <button className="link nodrag direita" onClick={() => { mtimeDaEdicao.current = nota.mtime; setRascunho(nota.texto); setAviso(''); }}>Editar</button>
            )}
            <button className={`link nodrag ${nota ? '' : 'direita'}`} title="Abrir no Obsidian" onClick={() => api.notaNoObsidian(data.caminho)}>Obsidian</button>
          </>
        ) : (
          <>
            <button className="link nodrag direita gravar" onClick={gravar}>Gravar</button>
            <button className="link nodrag" onClick={() => { setRascunho(null); setAviso(''); }}>Cancelar</button>
          </>
        )}
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Tirar do canvas" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      {aviso && <div className="aviso-nota">{aviso}</div>}
      {rascunho == null ? (
        <div className="corpo-nota nodrag nowheel" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <textarea
          className="editor-nota nodrag nowheel"
          value={rascunho}
          spellCheck={false}
          onChange={(e) => setRascunho(e.target.value)}
          onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); gravar(); } }}
        />
      )}
    </div>
  );
}

// ---------- Bloco Git do projeto ----------
// Branch, arquivos alterados (clique mostra o diff) e últimos commits da pasta do projeto, atualizados a cada
// poucos segundos enquanto o espaço está na tela. "Pedir review" abre uma sessão da Katarina ligada ao bloco.

const ROTULO_GIT = { M: 'mudou', A: 'novo', D: 'apagado', R: 'renomeado', '??': 'novo', U: 'conflito' };

function BlocoGit({ id, data, selected }) {
  const { deleteElements, addNodes, addEdges, getNode } = useReactFlow();
  const { ativo } = useContext(EspacoContexto);
  const [estado, setEstado] = useState(null);
  const [aberto, setAberto] = useState(null); // arquivo com o diff aberto
  const [diff, setDiff] = useState('');

  useEffect(() => {
    if (!ativo) return undefined;
    let vivo = true;
    const ler = () => api.gitEstado(data.pasta).then((e) => { if (vivo) setEstado(e); });
    ler();
    const t = setInterval(ler, 4000);
    return () => { vivo = false; clearInterval(t); };
  }, [data.pasta, ativo]);

  const verDiff = async (a) => {
    if (aberto === a.caminho) { setAberto(null); return; }
    setAberto(a.caminho);
    setDiff('carregando…');
    setDiff(await api.gitDiff(data.pasta, a.caminho, a.codigo));
  };

  const pedirReview = () => {
    const eu = getNode(id);
    const sessao = noTerminal('Review do Git', data.pasta, { x: eu.position.x, y: eu.position.y + (eu.height || 420) + 60 }, {
      promptInicial: `Revise as mudanças ainda não commitadas deste repositório (${data.pasta}): rode git status e git diff. `
        + 'Aponte bugs, riscos e melhorias, do mais grave ao menos grave, em português. Não altere nada ainda: só relate.',
    });
    addNodes(sessao);
    addEdges({ id: `g:${id}:${sessao.id}`, source: id, sourceHandle: 'baixo', target: sessao.id, targetHandle: 'cima', className: 'ligacao git', type: 'smoothstep' });
  };

  const arquivos = estado?.arquivos || [];
  return (
    <div className={`bloco git ${selected ? 'selecionado' : ''}`}>
      <NodeResizer minWidth={320} minHeight={200} isVisible={selected} color="#e0476f" />
      <div className="cabecalho">
        <span className={`ponto ${estado?.repo ? (arquivos.length ? 'trabalhando' : 'ociosa') : 'encerrado'}`} />
        <strong>Git</strong>
        {estado?.repo && <span className="sub"><Icone nome="git" tamanho={12} /> {estado.branch}{estado.frente ? ` ↑${estado.frente}` : ''}{estado.atras ? ` ↓${estado.atras}` : ''}</span>}
        <span className="sub direita">{estado?.repo ? `${arquivos.length} alterado${arquivos.length === 1 ? '' : 's'}` : ''}</span>
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Tirar do canvas" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      <div className="corpo-git nodrag nowheel">
        {!estado && <p className="vazio">lendo…</p>}
        {estado && !estado.repo && <p className="vazio">{estado.erro || 'esta pasta não é um repositório git'}</p>}
        {estado?.repo && (
          <>
            {arquivos.length === 0 && <p className="vazio">nada alterado desde o último commit</p>}
            {arquivos.map((a) => (
              <div key={a.caminho}>
                <button className={`arquivo-git ${aberto === a.caminho ? 'aberto' : ''}`} onClick={() => verDiff(a)} title="ver o que mudou">
                  <span className={`codigo-git c${a.codigo.trim()[0] === '?' ? 'n' : a.codigo.trim()[0]}`}>{ROTULO_GIT[a.codigo.trim()] || ROTULO_GIT[a.codigo.trim()[0]] || a.codigo}</span>
                  {a.caminho}
                </button>
                {aberto === a.caminho && (
                  <pre className="diff">{diff.split('\n').map((l, i) => (
                    <span key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'mais' : l.startsWith('-') && !l.startsWith('---') ? 'menos' : l.startsWith('@@') ? 'trecho' : ''}>{l}{'\n'}</span>
                  ))}</pre>
                )}
              </div>
            ))}
            {estado.commits.length > 0 && <div className="titulo-commits">Últimos commits</div>}
            {estado.commits.map((c) => (
              <div key={c.hash} className="commit"><code>{c.hash}</code> {c.assunto} <span>{c.quando}</span></div>
            ))}
          </>
        )}
      </div>
      {estado?.repo && arquivos.length > 0 && (
        <div className="rodape-git nodrag">
          <button onClick={pedirReview} title="Abre uma sessão da Katarina que revisa as mudanças (sem alterar nada)">Pedir review à Katarina</button>
        </div>
      )}
      <Handle type="source" position={Position.Bottom} id="baixo" />
    </div>
  );
}

// ---------- Bloco de tarefa ----------
// Tarefa do vault arrastada da barra lateral; a sessão aberta para ela fica ligada abaixo.

function BlocoTarefa({ id, data, selected }) {
  const { deleteElements, updateNodeData } = useReactFlow();
  const [erro, setErro] = useState(null);
  const concluir = async () => {
    const r = await api.tarefaConcluir(data.caminho, data.numero, data.texto);
    if (r.erro) setErro(r.erro);
    else updateNodeData(id, { feita: true });
  };
  return (
    <div className={`bloco tarefa ${data.feita ? 'feita' : ''} ${selected ? 'selecionado' : ''}`}>
      <div className="cabecalho">
        <input type="checkbox" className="nodrag" checked={Boolean(data.feita)} disabled={data.feita} onChange={concluir} title="Marcar como feita no vault" />
        <strong>Tarefa</strong>
        {data.vence && <span className="sub">{data.vence.split('-').reverse().slice(0, 2).join('/')}</span>}
        <span className="direita" />
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Tirar do canvas" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      <div className="texto-tarefa">{data.texto}</div>
      <div className="origem-tarefa">{erro || [PRIORIDADE[data.prioridade], data.caminho.replace(/\.md$/, '')].filter(Boolean).join(' · ')}</div>
      <Handle type="source" position={Position.Bottom} id="baixo" />
    </div>
  );
}

export const tiposDeNo = { terminal: BlocoTerminal, agente: BlocoAgente, navegador: BlocoNavegador, nota: BlocoNota, tarefa: BlocoTarefa, git: BlocoGit, midia: BlocoMidia, olho: BlocoOlho };

export function noGit(pasta, posicao, extra = {}) {
  return {
    id: extra.id || novoId('g'),
    type: 'git',
    position: posicao,
    dragHandle: '.cabecalho',
    width: extra.width || 520,
    height: extra.height || 420,
    data: { pasta },
  };
}

export const NO_NAVEGADOR = {
  id: 'navegador',
  type: 'navegador',
  position: { x: 1400, y: 60 },
  dragHandle: '.cabecalho',
  width: 720,
  height: 500,
  data: {},
};

export function noTerminal(titulo, cwd, posicao, extra = {}) {
  return {
    id: extra.id || novoId(),
    type: 'terminal',
    position: posicao,
    dragHandle: '.cabecalho',
    width: extra.width || ((extra.comando ?? 'claude') === 'claude' ? LARGURA_CHAT : LARGURA_TERM),
    height: extra.height || ((extra.comando ?? 'claude') === 'claude' ? ALTURA_CHAT : ALTURA_TERM),
    data: {
      // comando: 'claude' (sessão da Katarina) ou o de um app de terminal ('' = só o PowerShell, 'cmd.exe'…)
      titulo, cwd, comando: extra.comando ?? 'claude', sessao: null, encerrado: false,
      promptInicial: extra.promptInicial, semFoco: extra.semFoco, retomar: extra.retomar, agente: extra.agente,
    },
  };
}

export function noNota(caminho, posicao, extra = {}) {
  return {
    id: extra.id || novoId('n'),
    type: 'nota',
    position: posicao,
    dragHandle: '.cabecalho',
    width: extra.width || 520,
    height: extra.height || 480,
    data: { caminho },
  };
}

export function noTarefa(tarefa, posicao, extra = {}) {
  return {
    id: extra.id || novoId('k'),
    type: 'tarefa',
    position: posicao,
    dragHandle: '.cabecalho',
    width: extra.width || 360,
    height: extra.height || 120,
    data: { texto: tarefa.texto, caminho: tarefa.caminho, numero: tarefa.numero, vence: tarefa.vence, prioridade: tarefa.prioridade, feita: Boolean(tarefa.feita) },
  };
}

