// Bloco de vídeo, imagem ou áudio: tocar, comentar no segundo exato, aprovar e comparar versões. A resposta vai
// para a conversa que fez o arquivo.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, useReactFlow } from '@xyflow/react';
import { api, novoId, AcoesContexto } from './base.js';
import { BotoesBloco } from './navegar.jsx';
import { Icone } from './icones.jsx';

const relogio = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// "ep10-v2-leve.mp4" é a versão 2 de "ep10": as versões de um mesmo trabalho dividem um bloco só.
export function versaoDe(nome) {
  const base = nome.replace(/\.[^.]+$/, '').replace(/[-_ ](leve|final)(?=$|[-_ ])/gi, '');
  const m = base.match(/^(.*?)[-_ ]v(\d+)(?=$|[-_ .])/i);
  return m ? { chave: m[1].toLowerCase(), v: Number(m[2]), titulo: m[1] } : { chave: base.toLowerCase(), v: 1, titulo: base };
}

// Tamanho do bloco conforme a proporção do arquivo (cabeçalho e controles entram na conta).
const CONTROLES = { video: 146, audio: 146, image: 104 };
export function tamanhoMidia(tipo, prop, comparando) {
  if (tipo === 'audio') return { width: 380, height: 260 };
  const w = prop < 0.8 ? 340 : prop < 1.3 ? 480 : 620;
  return { width: comparando ? w * 2 : w, height: Math.round(w / prop) + CONTROLES[tipo] };
}

export function noMidia(info, sessao, extra = {}) {
  const v = versaoDe(info.nome);
  return {
    id: novoId('m'), type: 'midia', position: { x: 0, y: 0 }, dragHandle: '.cabecalho', ...tamanhoMidia(info.tipo, 9 / 16),
    data: { chave: v.chave, titulo: v.titulo, tipo: info.tipo, sessao, atual: 0, versoes: [{ caminho: info.caminho, v: v.v, mtime: info.mtime, estado: 'espera', notas: [] }] },
    ...extra,
  };
}

// Arquivo novo num espaço: vira versão nova de um bloco que já existe, ou um bloco novo. Citar de novo um arquivo
// que não mudou não faz nada (senão um vídeo aprovado voltaria a pedir aprovação).
export function receberMidia(nos, info, sessao) {
  const { chave, v } = versaoDe(info.nome);
  const no = nos.find((n) => n.type === 'midia' && n.data.chave === chave && n.data.tipo === info.tipo);
  if (!no) { const novo = noMidia(info, sessao); return { nos: [...nos, novo], id: novo.id, novo: true }; }
  const nova = { caminho: info.caminho, v, mtime: info.mtime, estado: 'espera', notas: [] };
  const i = no.data.versoes.findIndex((x) => x.caminho === info.caminho || x.v === v);
  let versoes = no.data.versoes;
  if (i >= 0) {
    if (versoes[i].caminho !== info.caminho || versoes[i].mtime >= info.mtime) return { nos, id: no.id };
    versoes = versoes.map((x, k) => (k === i ? nova : x)); // gravado de novo por cima
  } else versoes = [...versoes, nova].sort((a, b) => a.v - b.v);
  const data = { ...no.data, sessao: sessao || no.data.sessao, versoes, atual: versoes.indexOf(nova), comparar: false };
  return { nos: nos.map((n) => (n.id === no.id ? { ...n, data } : n)), id: no.id, novo: true };
}

const ROTULO = { espera: 'esperando seu OK', aprovado: 'aprovado', mudar: 'mudanças pedidas' };

export function BlocoMidia({ id, data, selected }) {
  const { deleteElements, updateNodeData } = useReactFlow();
  const acoes = useContext(AcoesContexto);
  const versao = data.versoes[data.atual] || data.versoes[0];
  const anterior = data.versoes[data.versoes.indexOf(versao) - 1];
  const comparando = Boolean(data.comparar && anterior);
  const [info, setInfo] = useState(undefined);
  const [infoAntes, setInfoAntes] = useState(null);
  const [tempo, setTempo] = useState(0);
  const [duracao, setDuracao] = useState(0);
  const [tocando, setTocando] = useState(false);
  const [comentando, setComentando] = useState(false);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const midia = useRef(null);
  const antes = useRef(null);
  const temTempo = data.tipo !== 'image';

  useEffect(() => { setInfo(undefined); setTempo(0); setDuracao(0); setTocando(false); setComentando(false); setErro(''); api.midiaInfo(versao.caminho).then(setInfo); }, [versao.caminho, versao.mtime]);
  useEffect(() => { setInfoAntes(null); if (comparando) api.midiaInfo(anterior.caminho).then(setInfoAntes); }, [comparando, anterior?.caminho]);

  const mudarVersao = (campos) => updateNodeData(id, (n) => ({ versoes: n.data.versoes.map((x) => (x.caminho === versao.caminho ? { ...x, ...campos } : x)) }));
  const medir = (w, h) => { if (w && h && Math.abs((data.prop || 0) - w / h) > 0.01) updateNodeData(id, { prop: w / h }); };

  const tocar = () => { const m = midia.current; if (!m) return; if (m.paused) m.play(); else m.pause(); };
  const irPara = (t) => { const m = midia.current; if (!m || !duracao) return; m.currentTime = Math.max(0, Math.min(duracao, t)); if (antes.current) antes.current.currentTime = m.currentTime; };
  // As duas versões tocam juntas: acerta a anterior quando ela se afasta.
  const aoAndar = () => { const m = midia.current; setTempo(m.currentTime); const a = antes.current; if (a && !a.ended && Math.abs(a.currentTime - m.currentTime) > 0.25) a.currentTime = m.currentTime; };

  const capturar = () => new Promise((ok) => {
    const m = midia.current;
    if (data.tipo !== 'video' || !m?.videoWidth) { ok(null); return; }
    const c = document.createElement('canvas');
    c.width = m.videoWidth; c.height = m.videoHeight;
    c.getContext('2d').drawImage(m, 0, 0);
    c.toBlob(async (b) => ok(b ? await api.midiaQuadro(new Uint8Array(await b.arrayBuffer()), `${data.chave}-v${versao.v}-${relogio(m.currentTime).replace(':', 'm')}s.jpg`) : null), 'image/jpeg', 0.88);
  });
  const comentar = () => { midia.current?.pause?.(); antes.current?.pause(); setComentando(true); };
  const guardar = async () => {
    const t = texto.trim();
    if (!t) return;
    const nota = { t: temTempo ? midia.current?.currentTime || 0 : null, texto: t, quadro: await capturar().catch(() => null) };
    mudarVersao({ notas: [...versao.notas, nota].sort((a, b) => (a.t || 0) - (b.t || 0)) });
    setTexto('');
    setComentando(false);
  };

  const responder = async (mensagem, estado) => {
    setEnviando(true);
    const r = await acoes.enviar(data.sessao, mensagem);
    setEnviando(false);
    if (r?.erro) { setErro(r.erro); return; }
    setErro('');
    mudarVersao({ estado });
  };
  const novas = versao.notas.filter((n) => !n.enviada);
  const arquivo = versao.caminho.split(/[\\/]/).pop();
  const aprovar = () => responder(`Aprovado: ${arquivo} (${versao.caminho})`, 'aprovado');
  const pedir = async () => {
    const linhas = novas.map((n) => `- ${n.t != null ? `${relogio(n.t)}: ` : ''}${n.texto}${n.quadro ? ` (quadro: ${n.quadro})` : ''}`);
    setEnviando(true);
    const r = await acoes.enviar(data.sessao, `Mudanças em ${arquivo} (${versao.caminho}):\n${linhas.join('\n')}`);
    setEnviando(false);
    if (r?.erro) { setErro(r.erro); return; }
    setErro('');
    mudarVersao({ estado: 'mudar', notas: versao.notas.map((n) => ({ ...n, enviada: true })) });
  };

  const tecla = (e) => {
    if (!temTempo || e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
    if (e.key === ' ') { e.preventDefault(); tocar(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); irPara(tempo - (e.shiftKey ? 1 / 24 : 1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); irPara(tempo + (e.shiftKey ? 1 / 24 : 1)); }
    else if (e.key.toLowerCase() === 'c') { e.preventDefault(); comentar(); }
  };
  const Tag = data.tipo === 'audio' ? 'audio' : 'video';

  return (
    <div className={`bloco midia ${versao.estado} ${selected ? 'selecionado' : ''}`} onKeyDown={tecla}>
      <NodeResizer minWidth={260} minHeight={220} isVisible={selected} color="#e0476f" />
      <Handle type="target" position={Position.Left} id="esquerda" />
      <div className="cabecalho">
        <strong title={versao.caminho}>{data.titulo}</strong>
        {data.versoes.length > 1 && (
          <span className="versoes nodrag">
            {data.versoes.map((x, i) => <button key={x.caminho} className={x === versao ? 'ativa' : ''} aria-pressed={x === versao} onClick={() => updateNodeData(id, { atual: i })}>v{x.v}</button>)}
          </span>
        )}
        <span className={`sub direita estado-midia ${versao.estado}`}>{ROTULO[versao.estado]}</span>
        <BotoesBloco id={id} preso={data.preso} />
        <button className="fechar nodrag" title="Tirar do canvas (o arquivo continua na pasta)" onClick={() => deleteElements({ nodes: [{ id }] })}><Icone nome="fechar" /></button>
      </div>
      <div className={`palco nodrag nopan ${comparando ? 'dois' : ''}`} tabIndex={0}>
        {info === null && <p className="vazio-chat">O arquivo não está mais neste lugar.</p>}
        {comparando && infoAntes && <div className="lado-palco"><video ref={antes} src={infoAntes.url} muted preload="auto" onClick={tocar} onLoadedData={() => { antes.current.currentTime = midia.current?.currentTime || 0; }} /><span>v{anterior.v}</span></div>}
        {info && (data.tipo === 'image'
          ? <>{comparando && infoAntes && <div className="lado-palco"><img src={infoAntes.url} alt={`v${anterior.v}`} /></div>}<div className="lado-palco"><img src={info.url} alt={data.titulo} onLoad={(e) => medir(e.target.naturalWidth, e.target.naturalHeight)} /></div></>
          : (
            <div className="lado-palco">
              <Tag
                ref={midia} src={info.url} preload="metadata" crossOrigin="anonymous" onClick={tocar}
                onLoadedMetadata={(e) => { setDuracao(e.target.duration || 0); medir(e.target.videoWidth, e.target.videoHeight); }}
                onTimeUpdate={aoAndar} onSeeked={aoAndar} onPlay={() => { setTocando(true); if (antes.current) { antes.current.currentTime = midia.current.currentTime; antes.current.play().catch(() => {}); } }} onPause={() => { setTocando(false); antes.current?.pause(); }}
                onError={() => setErro('Este arquivo não toca aqui. Abra a pasta e veja no seu programa.')}
              />
              {comparando && <span>v{versao.v}</span>}
              {!tocando && !comentando && <button className="tocar" aria-label="Tocar" onClick={tocar}><Icone nome="tocar" tamanho={26} /></button>}
            </div>
          ))}
        {comentando && (
          <form className="comentar" onSubmit={(e) => { e.preventDefault(); guardar(); }}>
            <input autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setComentando(false); }} aria-label="Comentário" placeholder={temTempo ? `O que mudar em ${relogio(tempo)}?` : 'O que mudar?'} />
            <button className="principal">Marcar</button>
          </form>
        )}
      </div>
      {versao.notas.length > 0 && (
        <div className="notas-midia nodrag nowheel">
          {versao.notas.map((n, i) => (
            <div key={i}>
              <button onClick={() => n.t != null && irPara(n.t)}>{n.t != null && <b>{relogio(n.t)}</b>} {n.texto}</button>
              {!n.enviada && <button className="tirar" aria-label="Tirar o comentário" onClick={() => mudarVersao({ notas: versao.notas.filter((_, k) => k !== i) })}><Icone nome="fechar" tamanho={12} /></button>}
            </div>
          ))}
        </div>
      )}
      {temTempo && (
        <div className="trilha nodrag" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); irPara((duracao * (e.clientX - r.left)) / r.width); }}>
          <i /><u style={{ width: `${duracao ? (100 * tempo) / duracao : 0}%` }} />
          {duracao > 0 && versao.notas.map((n, i) => n.t != null && <s key={i} style={{ left: `${(100 * n.t) / duracao}%` }} title={n.texto} />)}
        </div>
      )}
      {erro && <p className="erro-chat">{erro}</p>}
      <div className="acoes-midia nodrag">
        {temTempo && <span className="tempo-midia">{relogio(tempo)} / {relogio(duracao)}</span>}
        <button className="icone" title="Mostrar na pasta" aria-label="Mostrar na pasta" onClick={() => api.midiaPasta(versao.caminho)}><Icone nome="pasta" /></button>
        {anterior && data.tipo !== 'audio' && <button aria-pressed={comparando} onClick={() => updateNodeData(id, { comparar: !comparando })}>{comparando ? 'Só esta' : `Comparar v${anterior.v}`}</button>}
        <button onClick={comentar}>Comentar</button>
        {novas.length > 0
          ? <button className="principal" disabled={enviando} onClick={pedir}>Pedir {novas.length} {novas.length === 1 ? 'mudança' : 'mudanças'}</button>
          : <button className="principal" disabled={enviando || versao.estado === 'aprovado'} onClick={aprovar}>{versao.estado === 'aprovado' ? 'Aprovado' : 'Aprovar'}</button>}
      </div>
    </div>
  );
}
