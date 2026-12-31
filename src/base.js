// O que todos os blocos usam: a ponte com o processo principal, ids e as ações do espaço.
import { createContext } from 'react';

export const api = window.canvas;
let contador = 0;
export const novoId = (prefixo = 't') => `${prefixo}${Date.now().toString(36)}${contador++}`;

// enviar(sessao, texto), mostrar(caminho, sessao), irNo(id) e o que espera o usuário neste espaço.
export const AcoesContexto = createContext({ pendencias: [], trabalhando: 0 });
