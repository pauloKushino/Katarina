// Barras de progresso dos vídeos em render, no pé da barra lateral (aparecem em qualquer projeto).
import React, { useEffect, useState } from 'react';
import { api } from './blocos.jsx';
import { Icone } from './icones.jsx';

function duracao(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return 'menos de 1 min';
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function situacao(r) {
  if (r.estado === 'pronto') return 'pronto';
  if (r.estado === 'erro') return r.erro;
  if (r.estado === 'montando') return 'quadros prontos, montando o vídeo';
  if (r.estado === 'parado') return `parado há ${duracao(Date.now() - r.desde)}, sem quadro novo`;
  return r.falta == null ? 'calculando o tempo' : `faltam ${r.falta < 60000 ? '' : 'cerca de '}${duracao(r.falta)}`;
}

// Projeto dono: o de pasta mais funda que contém os quadros.
const donoDe = (r, projetos) => projetos
  .filter((p) => p.pasta && `${r.alvo.toLowerCase()}\\`.startsWith(`${p.pasta.toLowerCase().replace(/[\\/]+$/, '')}\\`))
  .sort((a, b) => b.pasta.length - a.pasta.length)[0];

export function Renders({ projetos, aoAbrir }) {
  const [lista, setLista] = useState([]);
  useEffect(() => {
    api.rendersListar().then(setLista).catch(() => {});
    return api.aoRendersMudou(setLista);
  }, []);
  // "parado há…" anda sozinho mesmo sem nada novo chegando
  const [, tique] = useState(0);
  const temParado = lista.some((r) => r.estado === 'parado');
  useEffect(() => {
    if (!temParado) return undefined;
    const i = setInterval(() => tique((n) => n + 1), 30000);
    return () => clearInterval(i);
  }, [temParado]);

  if (!lista.length) return null;
  return (
    <section className="renders" aria-label="Vídeos em render">
      {lista.map((r) => {
        const dono = donoDe(r, projetos);
        const pct = r.total ? Math.floor((100 * r.feitos) / r.total) : 0;
        return (
          <div key={r.id} className={`render r-${r.estado}`} title={r.alvo}>
            <div className="linha-render">
              <button className="nome" disabled={!dono} onClick={() => aoAbrir(dono)} title={dono ? `Abrir ${dono.nome}` : r.alvo}>{r.nome}</button>
              <span className="pct">{pct}%</span>
              {['pronto', 'erro', 'parado'].includes(r.estado) && <button className="tirar-render" aria-label="Tirar da lista" title="Tirar da lista (não apaga nada)" onClick={() => api.rendersRemover(r.id)}><Icone nome="fechar" tamanho={12} /></button>}
            </div>
            <div className="trilho-render" role="progressbar" aria-label={r.nome} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
            <div className="meta">{r.feitos} de {r.total} quadros · {situacao(r)}</div>
          </div>
        );
      })}
    </section>
  );
}
