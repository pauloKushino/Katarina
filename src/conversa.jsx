// O chat da sessão: mostra a conversa limpa (lida da transcrição) e escreve no terminal dela, que fica escondido.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

import { api } from './base.js';
import { Icone } from './icones.jsx';
const NA_TELA = 80;
const EXTENSAO_IMAGEM = /\.(png|jpe?g|webp|gif)$/i;
const nomeDe = (p) => p.split(/[\\/]/).pop();
const normal = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function Miniatura({ caminho, aoMostrar }) {
  const [info, setInfo] = useState(null);
  const imagem = EXTENSAO_IMAGEM.test(caminho);
  useEffect(() => { if (imagem) api.midiaInfo(caminho).then(setInfo); }, [caminho]);
  return (
    <button className={`miniatura ${imagem ? 'imagem' : ''}`} onClick={() => aoMostrar(caminho)} title={`Ver no canvas: ${caminho}`}>
      {info && <img src={info.url} alt="" loading="lazy" />}
      <span>{!imagem && <Icone nome="tocar" tamanho={11} />} {nomeDe(caminho)}</span>
    </button>
  );
}

const Fala = React.memo(function Fala({ item, aoMostrar }) {
  const html = useMemo(() => (item.tipo === 'kat' ? DOMPurify.sanitize(marked.parse(item.texto || '')) : ''), [item.texto]);
  return (
    <div className={`fala ${item.tipo} ${item.pendente ? 'pendente' : ''}`}>
      {item.via === 'telegram' && <small className="via">pelo Telegram</small>}
      {item.tipo === 'kat' ? <div className="texto-fala" dangerouslySetInnerHTML={{ __html: html }} /> : <div className="texto-fala">{item.texto}</div>}
      {item.midias?.length > 0 && <div className="miniaturas">{item.midias.map((m) => <Miniatura key={m} caminho={m} aoMostrar={aoMostrar} />)}</div>}
    </div>
  );
});

function Passos({ passos, vivo }) {
  const ultimo = passos[passos.length - 1].texto;
  if (passos.length === 1) return <p className={`passos ${vivo ? 'vivo' : ''}`}>{ultimo}</p>;
  return (
    <details className={`passos ${vivo ? 'vivo' : ''}`}>
      <summary>{vivo ? ultimo : `${passos.length} passos até aqui`}</summary>
      {passos.map((p) => <p key={p.id}>{p.texto}</p>)}
    </details>
  );
}

// Pedido de permissão do Claude Code, lido da tela do terminal.
function Permissao({ id, aoVerTerminal, aoAparecer }) {
  const [menu, setMenu] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    const ler = () => api.conversaPermissao(id).then((m) => { if (vivo) setMenu(m); });
    const t = setTimeout(ler, 400); // o menu aparece um instante depois do aviso
    return () => { vivo = false; clearTimeout(t); };
  }, [id]);
  useEffect(() => { if (menu) aoAparecer(); }, [menu]);
  const decidir = async (r) => { const x = await api.conversaDecidir(id, r); if (x?.erro) setErro(x.erro); };
  if (!menu) return null;
  const sempre = menu.opcoes.some((o) => /don.?t ask|always|sempre|não pergunt/i.test(o.texto));
  return (
    <div className="pedido-chat">
      <strong>Ela precisa da sua permissão</strong>
      {menu.opcoes.length > 0 && menu.pedido && <pre>{menu.pedido}</pre>}
      <div className="botoes-pedido">
        {menu.opcoes.length > 0 ? (
          <>
            <button className="principal" onClick={() => decidir('permitir')}>Permitir</button>
            {sempre && <button onClick={() => decidir('permitir sempre')}>Permitir sempre</button>}
            <button onClick={() => decidir('negar')}>Negar</button>
          </>
        ) : <button className="principal" onClick={aoVerTerminal}>Responder no terminal</button>}
      </div>
      {erro && <p className="erro-chat">{erro}</p>}
    </div>
  );
}

export function Conversa({ id, data, aoVerTerminal, aoMostrar, campo }) {
  const [itens, setItens] = useState([]);
  const [pendentes, setPendentes] = useState([]);
  const [quantos, setQuantos] = useState(NA_TELA);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [demorou, setDemorou] = useState(false);
  const lista = useRef(null);
  const noFim = useRef(true);
  const sessao = data.sessao;
  const ocupada = sessao?.status === 'busy';

  const juntar = (novos) => {
    setItens((antes) => {
      const vistos = new Set(antes.map((i) => i.id));
      const chegou = novos.filter((i) => !vistos.has(i.id));
      return chegou.length ? [...antes, ...chegou] : antes;
    });
    const ditos = novos.filter((i) => i.tipo === 'eu').map((i) => normal(i.texto));
    if (ditos.length) setPendentes((p) => p.filter((x) => !ditos.includes(normal(x.texto))));
  };

  useEffect(() => api.aoItensConversa((idT, novos) => { if (idT === id) juntar(novos); }), [id]);
  useEffect(() => {
    if (!sessao?.sessionId) return undefined;
    let vivo = true;
    setItens([]);
    // Os itens ao vivo que chegarem durante a leitura entram depois do histórico, sem repetir.
    api.conversaLer(id).then((historico) => {
      if (!vivo) return;
      setItens((aoVivo) => { const v = new Set(historico.map((i) => i.id)); return [...historico, ...aoVivo.filter((i) => !v.has(i.id))]; });
    });
    return () => { vivo = false; };
  }, [id, sessao?.sessionId]);
  useEffect(() => {
    setDemorou(false);
    if (sessao) return undefined;
    const t = setTimeout(() => setDemorou(true), 20000);
    return () => clearTimeout(t);
  }, [Boolean(sessao)]);

  // Acompanha o fim da conversa, a não ser que o usuário tenha subido para ler.
  const descer = () => { const el = lista.current; if (el && noFim.current) el.scrollTop = el.scrollHeight; };
  useEffect(descer, [itens, pendentes, ocupada, data.aviso]);

  const { grupos, escondidos, pergunta } = useMemo(() => {
    const respondidas = new Set(itens.filter((i) => i.tipo === 'respondida').map((i) => i.de));
    const todos = [];
    for (const i of itens) {
      if (i.tipo === 'respondida') continue;
      const ultimo = todos[todos.length - 1];
      if (i.tipo === 'passo') { if (ultimo?.passos) ultimo.passos.push(i); else todos.push({ id: i.id, passos: [i] }); }
      else todos.push(i.tipo === 'pergunta' ? { ...i, aberta: !respondidas.has(i.ref) } : i);
    }
    const ultimaPergunta = todos.filter((g) => g.tipo === 'pergunta').pop();
    return { grupos: todos.slice(-quantos), escondidos: Math.max(0, todos.length - quantos), pergunta: ultimaPergunta?.aberta && ocupada ? ultimaPergunta : null };
  }, [itens, quantos, ocupada]);

  const enviar = async () => {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    const r = await api.conversaEnviar(id, t);
    setEnviando(false);
    if (r?.erro) { setErro(r.erro); return; }
    setErro('');
    setTexto('');
    noFim.current = true;
    if (!t.startsWith('/')) setPendentes((p) => [...p, { id: `p${Date.now()}`, tipo: 'eu', texto: t, pendente: true }]);
  };
  const anexar = (caminhos) => { const c = caminhos.filter(Boolean); if (c.length) setTexto((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${c.map((x) => `"${x}"`).join(' ')} `); };
  const colar = async (ev) => {
    const imagens = [...ev.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (!imagens.length) return;
    ev.preventDefault();
    anexar(await Promise.all(imagens.map(async (f) => api.midiaColar(new Uint8Array(await f.arrayBuffer()), 'print.png'))));
  };
  const soltar = (ev) => {
    if (!ev.dataTransfer.files.length) return;
    ev.preventDefault();
    ev.stopPropagation(); // senão o canvas também receberia o arquivo
    anexar([...ev.dataTransfer.files].map((f) => api.caminhoDoArquivo(f)));
  };

  return (
    <div className="conversa nodrag nopan" onDrop={soltar} onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}>
      <div className="falas nowheel" ref={lista} onScroll={(e) => { const el = e.currentTarget; noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {escondidos > 0 && <button className="mais-falas" onClick={() => { noFim.current = false; setQuantos((q) => q + NA_TELA); }}>Mostrar anteriores ({escondidos})</button>}
        {!sessao && !data.encerrado && <p className="vazio-chat">{demorou ? 'Ela não abriu a conversa ainda. Pode haver algo para responder no terminal.' : 'Abrindo a conversa…'}</p>}
        {sessao && itens.length === 0 && pendentes.length === 0 && <p className="vazio-chat">Pronta. Escreva abaixo para começar.</p>}
        {grupos.map((g, i) => {
          if (g.passos) return <Passos key={g.id} passos={g.passos} vivo={ocupada && i === grupos.length - 1} />;
          if (g.tipo === 'marco') return <p key={g.id} className="marco">{g.texto}</p>;
          if (g.tipo === 'pergunta') return <div key={g.id} className="fala kat">{g.perguntas.map((q) => <p key={q.texto}><strong>{q.texto}</strong><br /><small>{q.opcoes.join(' · ')}</small></p>)}</div>;
          return <Fala key={g.id} item={g} aoMostrar={aoMostrar} />;
        })}
        {pendentes.map((p) => <Fala key={p.id} item={p} aoMostrar={aoMostrar} />)}
        {pergunta && <div className="pedido-chat"><strong>Ela espera sua escolha</strong><div className="botoes-pedido"><button className="principal" onClick={aoVerTerminal}>Responder no terminal</button></div></div>}
        {!pergunta && data.aviso?.tipo === 'permissao' && <Permissao id={id} aoVerTerminal={aoVerTerminal} aoAparecer={descer} />}
        {ocupada && !pergunta && <p className="trabalhando">Trabalhando</p>}
      </div>
      {(erro || data.encerrado || demorou) && (
        <p className="erro-chat">{erro || (data.encerrado ? 'Esta conversa foi encerrada.' : '')} {!data.encerrado && <button onClick={aoVerTerminal}>Ver terminal</button>}</p>
      )}
      <div className="escrever">
        <textarea
          ref={campo}
          rows={1}
          value={texto}
          aria-label="Mensagem para a Katarina"
          placeholder="Fale com a Katarina"
          disabled={data.encerrado}
          onChange={(e) => { setTexto(e.target.value); setErro(''); }}
          onPaste={colar}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); } }}
        />
        {ocupada && !texto.trim()
          ? <button onClick={() => api.conversaParar(id)} title="Interromper o que ela está fazendo">Parar</button>
          : <button className="principal" onClick={enviar} disabled={!texto.trim() || enviando}>Enviar</button>}
      </div>
    </div>
  );
}
