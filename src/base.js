// O que todos os blocos usam: a ponte com o processo principal, ids e as ações do espaço.
import { createContext } from 'react';

export const api = window.canvas;
let contador = 0;
export const novoId = (prefixo = 't') => `${prefixo}${Date.now().toString(36)}${contador++}`;

// Blocos de cada espaço montado (id -> { nome, blocos }), para a lista e o Ctrl+K. Fora do React de propósito: só é lido
// quando um dos dois abre, e assim nada redesenha a cada mudança.
export const blocosAbertos = new Map();

// focarNo(id), fixarNo(id), focado, enviar(sessao, texto), mostrar(caminho, sessao), irNo(id) e o que espera o usuário neste espaço.
export const AcoesContexto = createContext({ pendencias: [], trabalhando: 0 });
