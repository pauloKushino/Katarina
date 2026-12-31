// "Fale com a Katarina": uma caixa só, no pé do canvas. O pedido abre uma conversa no projeto certo, e o destino
// aparece sempre antes de enviar. Ordem: escolha do usuário (@projeto ou a lista), nome do projeto no texto e, só
// se nada disso disser, a IA sugere e ele confirma. Na dúvida, pergunta.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './base.js';
import { Icone } from './icones.jsx';
import { Anexos, comAnexos, useAnexos } from './anexos.jsx';

const simples = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const colado = (s) => simples(s).replace(/[^a-z0-9]/g, '');

// Projeto citado pelo nome inteiro ou pela tag. O nome mais longo ganha ("Katarina Canvas" não conta como "Katarina"),
// e "Katarina" sozinha é ela, não o projeto. Com dois projetos citados, não decide.
export function projetoNoTexto(texto, projetos) {
  let t = ` ${simples(texto).replace(/[^a-z0-9#]+/g, ' ')} `;
  const achados = [];
  for (const p of [...projetos].sort((a, b) => b.nome.length - a.nome.length)) {
    if (p.id === 'geral') continue;
    const nome = simples(p.nome).replace(/[^a-z0-9]+/g, ' ').trim();
    const formas = [`#${colado(p.tag)}`, ...(nome === 'katarina' ? ['projeto katarina'] : [nome, colado(p.nome)])].filter((f) => f.length > 2);
    const f = formas.find((x) => t.includes(` ${x} `));
    if (!f) continue;
    achados.push(p);
    t = t.split(` ${f} `).join(' | ');
  }
  return achados;
}

const comArroba = (termo, projetos) => {
  const q = colado(termo);
  return projetos.filter((p) => !q || colado(p.nome).includes(q) || colado(p.tag).includes(q))
    .sort((a, b) => Number(colado(b.nome).startsWith(q)) - Number(colado(a.nome).startsWith(q)));
};

export function Falar({ projetos, aoEnviar }) {
  const [texto, setTexto] = useState('');
  const [escolhido, setEscolhido] = useState(null); // id que o usuário escolheu (ou a sugestão que ele vai confirmar)
  const [fase, setFase] = useState('livre'); // livre | pensando | sugestao | duvida
  const [opcoes, setOpcoes] = useState([]);
  const [aviso, setAviso] = useState('');
  const [lista, setLista] = useState(false);
  const [marcado, setMarcado] = useState(0);
  const anexos = useAnexos(); // fora do texto: o caminho de um print não pode decidir o projeto
  const campo = useRef(null);
  const caixa = useRef(null);
  const pedido = useRef(0);

  const porId = (id) => projetos.find((p) => p.id === id);
  const citados = useMemo(() => projetoNoTexto(texto, projetos), [texto, projetos]);
  const destino = porId(escolhido) || (citados.length === 1 ? citados[0] : null);
  const arroba = texto.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u);
  const sugeridos = arroba ? comArroba(arroba[1], projetos).slice(0, 7) : [];
  const menu = lista ? projetos : sugeridos;

  useEffect(() => {
    const focar = () => campo.current?.focus();
    window.addEventListener('kc:falar', focar);
    return () => window.removeEventListener('kc:falar', focar);
  }, []);
  useEffect(() => {
    if (!lista) return undefined;
    const fora = (e) => { if (!caixa.current?.contains(e.target)) setLista(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [lista]);

  const voltar = () => { pedido.current++; setFase('livre'); setOpcoes([]); setAviso(''); };
  const escolher = (p) => {
    if (arroba) setTexto((t) => t.replace(/(^|\s)@[\p{L}\p{N}_-]*$/u, '$1'));
    voltar();
    setEscolhido(p ? p.id : null);
    setLista(false);
    setMarcado(0);
    campo.current?.focus();
  };
  const mudar = (v) => {
    // Editar o pedido desfaz a sugestão da IA; a escolha feita por ele fica.
    if (fase !== 'livre') { if (fase === 'sugestao') setEscolhido(null); voltar(); }
    setMarcado(0);
    // "@garimpatech arruma…" digitado inteiro, sem passar pela lista.
    const m = v.match(/(?:^|\s)@([\p{L}\p{N}_-]+)\s$/u);
    const p = m && projetos.find((x) => [colado(x.nome), colado(x.tag)].includes(colado(m[1])));
    if (p) { setEscolhido(p.id); setTexto(v.replace(/(^|\s)@[\p{L}\p{N}_-]+\s$/u, '$1')); return; }
    setTexto(v);
  };
  const enviarPara = (p) => {
    if (anexos.salvando) return;
    aoEnviar(p.id, comAnexos(texto, anexos.caminhos), texto.trim() || 'Imagem');
    anexos.limpar(anexos.caminhos);
    voltar();
    setTexto('');
    setEscolhido(null);
  };
  const enviar = async () => {
    const t = texto.trim();
    if ((!t && !anexos.caminhos.length) || anexos.salvando || fase === 'pensando') return;
    if (destino) { enviarPara(destino); return; }
    if (citados.length > 1) { setOpcoes(citados); setFase('duvida'); return; }
    if (!t) { setOpcoes(projetos.slice(0, 5)); setFase('duvida'); return; } // só imagem: não há o que a IA leia
    const meu = ++pedido.current;
    setFase('pensando');
    const r = await api.destinoSugerir(t).catch((e) => ({ erro: e.message }));
    if (meu !== pedido.current) return; // ele mudou o texto ou escolheu enquanto ela pensava
    if (r?.certo && porId(r.projeto)) { setEscolhido(r.projeto); setFase('sugestao'); return; }
    const ops = (r?.opcoes || []).map(porId).filter(Boolean);
    setAviso(r?.erro ? 'Não consegui sugerir agora.' : '');
    setOpcoes(ops.length ? ops : projetos.slice(0, 5));
    setFase('duvida');
  };
  const teclas = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (menu.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMarcado((m) => (m + (e.key === 'ArrowDown' ? 1 : -1) + menu.length) % menu.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); escolher(menu[Math.min(marcado, menu.length - 1)]); return; }
    }
    if (e.key === 'Escape') { if (lista) setLista(false); else if (fase !== 'livre') { if (fase === 'sugestao') setEscolhido(null); voltar(); } else e.currentTarget.blur(); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
  };

  return (
    <div className="falar" ref={caixa} onDrop={anexos.soltar} onDragOver={anexos.sobre}>
      {fase !== 'livre' && (
        <div className="resposta-falar" role="status">
          {fase === 'pensando' && 'Vendo de qual projeto é…'}
          {fase === 'sugestao' && <>Parece ser de <strong>{destino?.nome}</strong>. Enter abre a conversa lá, ou troque o destino.</>}
          {fase === 'duvida' && <><span>{aviso} De qual projeto é?</span>{opcoes.map((p) => <button key={p.id} onClick={() => enviarPara(p)}>{p.nome}</button>)}<button className="outro" onClick={() => { setLista(true); campo.current?.focus(); }}>Outro…</button></>}
        </div>
      )}
      {menu.length > 0 && (
        <div className="menu-falar" role="listbox" aria-label="Projetos">
          {menu.map((p, i) => <button key={p.id} role="option" aria-selected={i === marcado} className={i === marcado ? 'marcado' : ''} onMouseEnter={() => setMarcado(i)} onClick={() => escolher(p)}>{p.nome}</button>)}
        </div>
      )}
      <Anexos anexos={anexos} />
      <div className="linha-falar">
        <button className={`destino ${destino ? 'definido' : ''}`} aria-haspopup="listbox" aria-expanded={lista} title="Projeto onde a conversa abre. Clique para trocar, ou escreva @projeto." onClick={() => { setLista(!lista); setMarcado(0); campo.current?.focus(); }}>
          <span>{destino ? destino.nome : 'Automático'}</span><Icone nome="abaixo" tamanho={12} />
        </button>
        {escolhido && <button className="limpar-destino" aria-label="Voltar ao automático" title="Voltar ao automático" onClick={() => escolher(null)}><Icone nome="fechar" tamanho={12} /></button>}
        <textarea ref={campo} rows={1} value={texto} aria-label="Pedido para a Katarina" placeholder="Fale com a Katarina. Use @ para escolher o projeto" onChange={(e) => mudar(e.target.value)} onKeyDown={teclas} onPaste={anexos.colar} />
        <button className="principal" disabled={(!texto.trim() && !anexos.caminhos.length) || anexos.salvando || fase === 'pensando'} onClick={enviar}>{destino ? 'Abrir conversa' : 'Enviar'}</button>
      </div>
    </div>
  );
}
