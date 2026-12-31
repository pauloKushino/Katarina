// Imagens e arquivos anexados a um pedido: colar (Ctrl+V) ou soltar. Ficam em miniatura acima do campo e só viram
// caminho entre aspas na hora de enviar, que é como o Claude Code lê a imagem.
import React, { useEffect, useState } from 'react';
import { api } from './base.js';
import { Icone } from './icones.jsx';

const EXTENSAO_IMAGEM = /\.(png|jpe?g|webp|gif)$/i;
const TIPOS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const nomeDe = (p) => p.split(/[\\/]/).pop();

export const comAnexos = (texto, caminhos) => [texto.trim(), ...caminhos.map((c) => `"${c}"`)].filter(Boolean).join(' ');

// O caminho de volta: separa as imagens citadas numa mensagem já enviada, para mostrar a miniatura no lugar.
export function separarImagens(texto) {
  const imagens = [];
  const resto = String(texto || '').replace(/"([a-z]:\\[^"\n]+\.(?:png|jpe?g|webp|gif))"/gi, (_t, c) => { imagens.push(c); return ''; });
  return imagens.length ? { texto: resto.replace(/ {2,}/g, ' ').trim(), imagens } : { texto, imagens };
}

export function useAnexos() {
  const [caminhos, setCaminhos] = useState([]);
  const [salvando, setSalvando] = useState(0);
  const [erro, setErro] = useState('');
  const juntar = (novos) => setCaminhos((antes) => [...new Set([...antes, ...novos.filter(Boolean)])]);

  const colar = async (ev) => {
    const arquivos = [...ev.clipboardData.files];
    if (!arquivos.length) return;
    ev.preventDefault();
    setErro('');
    setSalvando((n) => n + 1);
    try {
      juntar(await Promise.all(arquivos.map(async (f) => {
        const noDisco = api.caminhoDoArquivo(f); // copiado do Explorador: já tem caminho
        if (noDisco) return noDisco;
        if (!TIPOS[f.type]) throw new Error(`não sei colar ${f.type || 'este arquivo'}`);
        return api.midiaColar(new Uint8Array(await f.arrayBuffer()), `print.${TIPOS[f.type]}`);
      })));
    } catch (e) { setErro(`Não consegui colar: ${e.message}`); }
    setSalvando((n) => n - 1);
  };
  const soltar = (ev) => {
    if (!ev.dataTransfer.files.length) return;
    ev.preventDefault();
    ev.stopPropagation(); // senão o canvas também receberia o arquivo
    setErro('');
    juntar([...ev.dataTransfer.files].map((f) => api.caminhoDoArquivo(f)));
  };
  const sobre = (ev) => { if (ev.dataTransfer.types.includes('Files')) ev.preventDefault(); };
  return {
    caminhos, erro, salvando: salvando > 0, colar, soltar, sobre,
    tirar: (c) => setCaminhos((l) => l.filter((x) => x !== c)),
    // Tira só o que foi enviado: o que ele colou durante o envio fica.
    limpar: (enviados) => { setCaminhos((l) => l.filter((x) => !enviados.includes(x))); setErro(''); },
  };
}

function Anexo({ caminho, aoTirar }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { if (EXTENSAO_IMAGEM.test(caminho)) api.midiaInfo(caminho).then((i) => setUrl(i?.url || null)); }, [caminho]);
  return (
    <div className="anexo" title={caminho}>
      {url ? <img src={url} alt="Imagem anexada" /> : <span>{nomeDe(caminho)}</span>}
      <button aria-label={`Tirar ${nomeDe(caminho)}`} title="Tirar" onClick={() => aoTirar(caminho)}><Icone nome="fechar" tamanho={10} /></button>
    </div>
  );
}

export function Anexos({ anexos }) {
  if (!anexos.caminhos.length && !anexos.salvando && !anexos.erro) return null;
  return (
    <div className="anexos">
      {anexos.caminhos.map((c) => <Anexo key={c} caminho={c} aoTirar={anexos.tirar} />)}
      {anexos.salvando && <small>Colando…</small>}
      {anexos.erro && <small className="erro" role="alert">{anexos.erro}</small>}
    </div>
  );
}
