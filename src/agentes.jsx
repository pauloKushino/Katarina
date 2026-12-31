// Mapa dos agentes por área. Quem aparece trabalhando está mesmo: o processo principal acompanha as transcrições
// das sessões abertas no canvas. Clicar num agente abre uma conversa direto com ele.
import React, { useEffect, useState } from 'react';
import { api } from './base.js';
import { Icone } from './icones.jsx';

export function useAtivos() {
  const [ativos, setAtivos] = useState([]);
  useEffect(() => {
    api.agentesAtivos().then(setAtivos).catch(() => {});
    return api.aoAgentesAtivos(setAtivos);
  }, []);
  return ativos;
}

export function BotaoAgentes({ aberto, aoClicar }) {
  const n = useAtivos().filter((a) => a.trabalhando).length;
  return (
    <button className={`botao-agentes ${aberto ? 'aberto' : ''}`} aria-pressed={aberto} onClick={aoClicar} title="Mapa dos agentes (Ctrl+Shift+A)">
      <Icone nome="agentes" /> Agentes {n > 0 && <span className="trabalhando-agora">{n} trabalhando</span>}
    </button>
  );
}

const minutos = (ms) => Math.floor((Date.now() - ms) / 60000);
function situacao(a) {
  if (!a.trabalhando) return 'conversa aberta';
  const m = a.ultimo ? minutos(a.ultimo) : 0;
  return m >= 2 ? `sem novidade há ${m} min` : 'trabalhando';
}
// Só a primeira frase: o resto da descrição é instrução para a IA e fica no title.
const resumo = (d) => {
  const util = d.replace(/^\S+ etapa d[^.:]*[.:]\s*/, ''); // "Primeira etapa da sala de roteiro…": a coluna já diz
  return (util.match(/^.+?[.!?](?=\s|$)/)?.[0] || util).replace(/^./, (c) => c.toUpperCase());
};

export function MapaAgentes({ espacos, atual, aoFechar, aoAbrir, aoIr }) {
  const [grupos, setGrupos] = useState(null);
  const [destino, setDestino] = useState(atual);
  const ativos = useAtivos();
  const [, tique] = useState(0);
  useEffect(() => { api.agentesListar().then(setGrupos).catch(() => setGrupos([])); }, []);
  useEffect(() => setDestino(atual), [atual]);
  useEffect(() => { const t = setInterval(() => tique((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') aoFechar(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
  if (!grupos) return <section className="mapa-agentes"><p className="dica">Lendo os agentes…</p></section>;

  const nomes = new Set(grupos.flatMap((g) => g.agentes.map((a) => a.nome)));
  const deFora = [...new Set(ativos.map((a) => a.tipo).filter((t) => !nomes.has(t)))]; // os que já vêm com o Claude Code
  const nomeEspaco = (id) => espacos.find((e) => e.id === id)?.nome || 'Geral';
  const total = grupos.reduce((s, g) => s + g.agentes.length, 0);
  const n = ativos.filter((a) => a.trabalhando).length;

  const presencas = (nome) => ativos.filter((a) => a.tipo === nome).map((a) => (
    <button key={a.id} className={`presenca ${a.trabalhando ? 'ativa' : ''}`} title={a.titulo ? `${a.titulo}\nClique para ir até lá` : 'Ir até lá'} onClick={() => aoIr(a.espaco, a.no)}>
      <span className="ponto" /> {situacao(a)} <small>{nomeEspaco(a.espaco)}</small>
    </button>
  ));

  return (
    <section className="mapa-agentes" aria-label="Mapa dos agentes">
      <header>
        <h2>Agentes</h2>
        <span className="conta-agentes">{total} no total, {n ? `${n} trabalhando agora` : 'nenhum trabalhando agora'}</span>
        <label>Abrir conversa em <select value={destino} onChange={(e) => setDestino(e.target.value)}>{espacos.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></label>
        <button className="fechar-mapa" aria-label="Fechar o mapa" title="Fechar (Esc)" onClick={aoFechar}><Icone nome="fechar" /></button>
      </header>
      {total === 0 && <p className="dica">Nenhum agente em ~/.claude/agents.</p>}
      <div className="areas">
        {grupos.map((g) => (
          <div key={g.area} className="area-agentes">
            <h3>{g.area} <span>{g.agentes.length}</span></h3>
            {g.agentes.map((a) => (
              <div key={a.nome} className={`agente-mapa ${ativos.some((x) => x.tipo === a.nome && x.trabalhando) ? 'ativo' : ''}`}>
                <button className="abrir-agente" title={`${a.descricao}\n\nClique para abrir uma conversa com ele em ${nomeEspaco(destino)}`} onClick={() => aoAbrir(destino, a.nome)}>
                  <strong>{a.nome}</strong>
                  <span>{resumo(a.descricao)}</span>
                </button>
                {presencas(a.nome)}
              </div>
            ))}
          </div>
        ))}
        {deFora.length > 0 && (
          <div className="area-agentes">
            <h3>Do Claude Code <span>{deFora.length}</span></h3>
            {deFora.map((t) => <div key={t} className="agente-mapa ativo"><div className="abrir-agente"><strong>{t}</strong></div>{presencas(t)}</div>)}
          </div>
        )}
      </div>
    </section>
  );
}
