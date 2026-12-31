// O que todos os blocos usam: a ponte com o processo principal, ids e as ações do espaço.
import { createContext } from 'react';

export const api = window.canvas;
let contador = 0;
// Prioridade do Obsidian Tasks (emoji na nota) em palavra.
export const PRIORIDADE = { '🔺': 'urgente', '⏫': 'prioridade alta', '🔼': 'prioridade média', '🔽': 'prioridade baixa', '⏬': 'sem pressa' };
export const novoId = (prefixo = 't') => `${prefixo}${Date.now().toString(36)}${contador++}`;

// Blocos de cada espaço montado (id -> { nome, blocos }), para a lista e o Ctrl+K. Fora do React de propósito: só é lido
// quando um dos dois abre, e assim nada redesenha a cada mudança.
export const blocosAbertos = new Map();

// Pedido para um espaço (abrir sessão, focar bloco…). Se ele ainda está montando, espera e recebe ao ficar pronto.
export const pedidosGuardados = new Map();
export function pedirAoEspaco(espaco, acao) {
  if (blocosAbertos.has(espaco)) window.dispatchEvent(new CustomEvent('kc:acao', { detail: { espaco, ...acao } }));
  else pedidosGuardados.set(espaco, [...(pedidosGuardados.get(espaco) || []), acao]);
}

// focarNo(id), fixarNo(id), focado, enviar(sessao, texto), mostrar(caminho, sessao), irNo(id) e o que espera o usuário neste espaço.
export const AcoesContexto = createContext({ pendencias: [], trabalhando: 0 });
