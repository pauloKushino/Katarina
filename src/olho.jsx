// O olho da Katarina: mostra de longe se ela trabalha, espera você ou está livre. Embaixo, o que espera você.
import React, { useContext } from 'react';
import { AcoesContexto } from './base.js';
import { BotoesBloco } from './navegar.jsx';

const TITULO = { espera: 'Esperando você', trabalhando: 'Trabalhando', livre: 'Livre' };

export function Olho({ estado, tamanho }) {
  const aberto = estado !== 'livre';
  return (
    <svg className={`olho ${estado}`} width={tamanho} height={tamanho} viewBox="0 0 200 200" fill="none" role="img" aria-label={TITULO[estado]}>
      <circle className="marcas" cx="100" cy="100" r="88" strokeWidth="10" strokeDasharray="1.5 7.715" />
      <circle className="aro" cx="100" cy="100" r="72" strokeWidth="2" />
      {estado === 'espera' && <path className="arco" d="M100 28a72 72 0 0 1 68 48" strokeWidth="7" />}
      <path className="palpebra" d={aberto ? 'M28 100Q100 34 172 100Q100 166 28 100Z' : 'M28 100Q100 84 172 100Q100 142 28 100Z'} strokeWidth="2.5" />
      {aberto && <><circle className="iris" cx="100" cy="100" r="29" /><path className="pupila" d={estado === 'trabalhando' ? 'M100 73Q104 100 100 127Q96 100 100 73Z' : 'M100 74Q111 100 100 126Q89 100 100 74Z'} /></>}
    </svg>
  );
}

export const NO_OLHO = { id: 'olho', type: 'olho', position: { x: 0, y: 0 }, dragHandle: '.cabeca-olho', width: 320, height: 380, deletable: false, data: {} };

export function BlocoOlho({ id, data }) {
  const { pendencias, trabalhando, irNo } = useContext(AcoesContexto);
  const estado = pendencias.length ? 'espera' : trabalhando ? 'trabalhando' : 'livre';
  return (
    <div className="bloco-olho">
      <BotoesBloco id={id} preso={data.preso} />
      <div className="cabeca-olho">
        <Olho estado={estado} tamanho={190} />
        <strong>{TITULO[estado]}</strong>
        {estado === 'espera' && trabalhando > 0 && <small>e trabalhando em outra coisa</small>}
      </div>
      <div className="fila nodrag nowheel">
        {pendencias.map((p) => <button key={p.id} onClick={() => irNo(p.id)}><span>{p.titulo}</span><small>{p.motivo}</small></button>)}
      </div>
    </div>
  );
}
