// Achar e arrumar blocos: botões de focar e fixar no cabeçalho, a lista de blocos abertos (deste projeto e dos
// outros que estão abertos) e a conta das conversas lado a lado.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { AcoesContexto, blocosAbertos } from './base.js';
import { Icone } from './icones.jsx';

export function BotoesBloco({ id, preso }) {
  const { focado, focarNo, fixarNo } = useContext(AcoesContexto);
  const perto = focado === id;
  return (
    <span className="botoes-bloco nodrag">
      <button className={`fixar ${preso ? 'preso' : ''}`} aria-pressed={Boolean(preso)} aria-label={preso ? 'Soltar bloco' : 'Fixar bloco'} title={preso ? 'Soltar: volta a poder mover e arrumar' : 'Fixar aqui: nem o Arrumar tira do lugar'} onClick={() => fixarNo(id)}><Icone nome="fixar" /></button>
      <button className="focar" aria-pressed={perto} aria-label={perto ? 'Voltar à vista anterior' : 'Focar bloco'} title={perto ? 'Voltar à vista anterior' : 'Focar: aproximar este bloco'} onClick={() => focarNo(id)}><Icone nome={perto ? 'voltar' : 'focar'} /></button>
    </span>
  );
}

const nomeDe = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const TIPO = { terminal: 'conversa', agente: 'subagente', nota: 'nota', git: 'git', tarefa: 'tarefa', midia: 'mídia', navegador: 'navegador' };
const ORDEM = Object.keys(TIPO);

// O que a lista e o Ctrl+K mostram de cada bloco.
export function descreverBlocos(nos) {
  return nos.filter((n) => TIPO[n.type]).map((n) => {
    const d = n.data;
    const b = { id: n.id, tipo: TIPO[n.type], ordem: ORDEM.indexOf(n.type), preso: Boolean(d.preso), estado: '' };
    if (n.type === 'terminal') {
      if (d.comando !== 'claude') b.tipo = 'terminal';
      b.titulo = d.titulo;
      b.sub = d.agente && d.agente !== d.titulo ? d.agente : nomeDe(d.cwd);
      b.estado = d.encerrado ? 'encerrada' : d.aviso?.tipo === 'permissao' ? 'precisa de você' : d.aviso ? 'sua vez' : d.sessao?.status === 'busy' ? 'trabalhando' : '';
    } else if (n.type === 'agente') { b.titulo = d.tipo; b.sub = d.titulo; b.estado = d.status === 'rodando' ? 'trabalhando' : ''; }
    else if (n.type === 'nota') b.titulo = nomeDe(d.caminho).replace(/\.md$/, '');
    else if (n.type === 'git') { b.titulo = 'Git'; b.sub = nomeDe(d.pasta); }
    else if (n.type === 'tarefa') b.titulo = d.texto;
    else if (n.type === 'midia') { b.titulo = d.titulo; b.estado = d.versoes[d.atual]?.estado === 'espera' ? 'para aprovar' : ''; }
    else b.titulo = 'Navegador';
    return b;
  }).sort((a, b) => a.ordem - b.ordem);
}

export function ListaBlocos({ espaco, blocos }) {
  const [aberta, setAberta] = useState(false);
  const caixa = useRef(null);
  useEffect(() => {
    const abrir = (ev) => { if (ev.detail === espaco) setAberta((v) => !v); };
    window.addEventListener('kc:lista-blocos', abrir);
    return () => window.removeEventListener('kc:lista-blocos', abrir);
  }, [espaco]);
  useEffect(() => {
    if (!aberta) return undefined;
    caixa.current.querySelector('.item-bloco')?.focus();
    const fora = (e) => { if (!caixa.current?.contains(e.target)) setAberta(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberta]);
  const teclas = (e) => {
    if (e.key === 'Escape') { setAberta(false); caixa.current.querySelector('button').focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const itens = [...caixa.current.querySelectorAll('.item-bloco')];
    itens[(itens.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + itens.length) % itens.length]?.focus();
  };
  const ir = (e, no) => { setAberta(false); window.dispatchEvent(new CustomEvent('kc:ir', { detail: { espaco: e, no } })); };
  const grupos = aberta ? [[espaco, { nome: 'Neste projeto', blocos }], ...[...blocosAbertos].filter(([e, g]) => e !== espaco && g.blocos.length)] : [];
  return (
    <div className="lista-blocos" ref={caixa} onKeyDown={teclas}>
      <button className={aberta ? 'aberto' : ''} aria-haspopup="menu" aria-expanded={aberta} title="Pular para um bloco aberto (Ctrl+Shift+B)" onClick={() => setAberta(!aberta)}><Icone nome="blocos" /><span className="rotulo">Blocos</span> <span className="quantos">{blocos.length}</span></button>
      {aberta && (
        <div className="menu-blocos" role="menu">
          {!blocos.length && <p className="dica">Nenhum bloco aberto neste projeto.</p>}
          {grupos.map(([e, g]) => g.blocos.length > 0 && (
            <React.Fragment key={e}>
              <div className="titulo-grupo">{g.nome}</div>
              {g.blocos.map((b) => (
                <button key={b.id} role="menuitem" className="item-bloco" onClick={() => ir(e, b.id)}>
                  <span className="tipo">{b.tipo}</span>
                  <span className="titulo">{b.titulo}{b.sub && <small> {b.sub}</small>}</span>
                  {b.preso && <Icone nome="fixar" tamanho={12} />}
                  {b.estado && <span className="estado">{b.estado}</span>}
                </button>
              ))}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

// Lado a lado: cada conversa ocupa a altura da tela. Se não couberem, a fila continua para a direita.
const FOLGA = 12;
const MINIMO = 380;
export function caixasLadoALado(quantas, { w, h }) {
  const width = Math.max(MINIMO, Math.floor((w - FOLGA * (quantas + 1)) / quantas));
  return Array.from({ length: quantas }, (_, i) => ({ x: FOLGA + i * (width + FOLGA), y: FOLGA, width, height: h - FOLGA * 2 }));
}
