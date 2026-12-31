// Arrumação automática do canvas. Colunas da esquerda para a direita: conversas (e tarefas), olho com subagentes,
// notas e git, vídeos e imagens, navegador. Bloco que o usuário moveu (data.fixo) ou fixou (data.preso) fica onde está e os outros
// desviam. O botão Arrumar solta os movidos, nunca os fixados.

const COLUNA = { tarefa: 0, terminal: 0, olho: 1, agente: 1, nota: 1, git: 1, midia: 2, navegador: 3 };
const ORDEM = { olho: 0, agente: 1, nota: 2, git: 3 };
const INICIO = { x: 40, y: 40 };
const ESPACO = 28;
const ALTURA = 860; // passou disto, continua na coluna ao lado

const medida = (n) => ({ w: n.width || n.measured?.width || 400, h: n.height || n.measured?.height || 300 });
const batem = (a, b) => a.x < b.x + b.w + ESPACO && b.x < a.x + a.w + ESPACO && a.y < b.y + b.h + ESPACO && b.y < a.y + a.h + ESPACO;

const parado = (n) => Boolean(n.data?.fixo || n.data?.preso);

export function arrumar(nos) {
  const fixos = nos.filter(parado).map((n) => ({ ...n.position, ...medida(n) }));
  const pos = new Map();
  let x = INICIO.x;
  for (let c = 0; c <= 3; c++) {
    const grupo = nos.filter((n) => !parado(n) && (COLUNA[n.type] ?? 1) === c);
    if (!grupo.length) continue;
    if (c === 1) grupo.sort((a, b) => (ORDEM[a.type] ?? 9) - (ORDEM[b.type] ?? 9)); // sort é estável: mantém a chegada
    let y = INICIO.y;
    let largura = 0;
    for (const n of grupo) {
      const { w, h } = medida(n);
      if (y > INICIO.y && y + h > INICIO.y + ALTURA) { x += largura + ESPACO; y = INICIO.y; largura = 0; }
      for (let hit; (hit = fixos.find((f) => batem({ x, y, w, h }, f)));) y = hit.y + hit.h + ESPACO;
      pos.set(n.id, { x, y });
      y += h + ESPACO;
      largura = Math.max(largura, w);
    }
    x += largura + ESPACO;
  }
  // Devolve a mesma lista se nada mudou de lugar (o React não redesenha à toa).
  let mudou = false;
  const novos = nos.map((n) => {
    const p = pos.get(n.id);
    if (!p || (p.x === n.position.x && p.y === n.position.y)) return n;
    mudou = true;
    return { ...n, position: p };
  });
  return mudou ? novos : nos;
}
