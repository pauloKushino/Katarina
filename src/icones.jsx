// Ícones de traço, todos na mesma grade (16) e na cor do texto de quem os usa.
import React from 'react';

const TRACOS = {
  focar: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  voltar: <path d="M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5" />,
  fixar: <path d="M5.5 2.5h5M6.5 2.5v4L4 9.5h8l-2.5-3v-4M8 9.5v4" />,
  blocos: <path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h11" />,
  agentes: <path d="M8 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3.5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7 6.3 4.5 9.8M9 6.3l2.5 3.5" />,
  mais: <path d="M8 3.5v9M3.5 8h9" />,
  busca: <path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3" />,
  apps: <path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z" />,
  nota: <path d="M4 2.5h5.5L12 5v8.5H4zM6 7.5h4M6 10h4" />,
  video: <path d="M2.5 4H10v8H2.5zM10 7l3.5-2v6L10 9" />,
  terminal: <path d="M2.5 3h11v10h-11zM5 6l2 2-2 2M8.5 10H11" />,
  conversa: <path d="M2.5 3.5h11v7.5H8l-3 2.5V11H2.5z" />,
  navegador: <path d="M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM2.5 8h11M8 2.5c-3.5 3.5-3.5 7.5 0 11M8 2.5c3.5 3.5 3.5 7.5 0 11" />,
  git: <path d="M5 2.5v11M5 9.5c0-2.5 6-1.500 6-4M11 2.5a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z" />,
  pasta: <path d="M2.5 4h4l1.500 1.500h5.500v7h-11z" />,
  arrumar: <path d="M2.5 2.5h5v7h-5zM9.5 2.5h4v3h-4zM9.5 7.5h4v6h-4zM2.5 11.5h5v2h-5z" />,
  limpar: <path d="M3 4.5h10M6 4.5v-2h4v2M4.500 4.500l.5 9h6l.5-9" />,
  opcoes: <path d="M3.500 8h.01M8 8h.01M12.500 8h.01" strokeWidth="2.200" />,
  ajustes: <path d="M2.500 5h6M11.500 5h2M2.500 11h2M7.500 11h6M10 3.500v3M6 9.500v3" />,
  recarregar: <path d="M13 8a5 5 0 1 1-1.500-3.500M13 2.500v3h-3" />,
  esquerda: <path d="M13 8H3M7 4L3 8l4 4" />,
  fora: <path d="M6 3.500h6.500V10M12.500 3.500l-8.500 8.500" />,
  tocar: <path d="M5 3l8 5-8 5z" fill="currentColor" />,
  parar: <path d="M4 4h8v8H4z" fill="currentColor" />,
  lapis: <path d="M3 13l.7-3L10.500 3.200l2.300 2.300L6 12.300z" />,
  certo: <path d="M3.500 8.500l3 3 6-7" />,
  data: <path d="M3 4h10v9H3zM3 7h10M5.500 2.500V4M10.500 2.500V4" />,
  abaixo: <path d="M4 6l4 4 4-4" />,
  fechar: <path d="M4 4l8 8M12 4l-8 8" />,
  lado: <path d="M2.5 3h3v10h-3zM6.5 3h3v10h-3zM10.5 3h3v10h-3z" />,
};

export const Icone = ({ nome, tamanho = 14 }) => (
  <svg className={`icone i-${nome}`} width={tamanho} height={tamanho} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TRACOS[nome]}</svg>
);
