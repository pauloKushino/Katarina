// Ícones de traço, todos na mesma grade (16) e na cor do texto de quem os usa.
import React from 'react';

const TRACOS = {
  focar: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  voltar: <path d="M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5" />,
  fixar: <path d="M5.5 2.5h5M6.5 2.5v4L4 9.5h8l-2.5-3v-4M8 9.5v4" />,
  blocos: <path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h11" />,
  agentes: <path d="M8 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3.5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7 6.3 4.5 9.8M9 6.3l2.5 3.5" />,
  abaixo: <path d="M4 6l4 4 4-4" />,
  fechar: <path d="M4 4l8 8M12 4l-8 8" />,
  lado: <path d="M2.5 3h3v10h-3zM6.5 3h3v10h-3zM10.5 3h3v10h-3z" />,
};

export const Icone = ({ nome, tamanho = 14 }) => (
  <svg className={`icone i-${nome}`} width={tamanho} height={tamanho} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TRACOS[nome]}</svg>
);
