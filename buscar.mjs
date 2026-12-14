// Busca do Ctrl+K, rodada num processo node separado (o índice de conversas usa node:sqlite e reindexa a cada
// busca: no processo principal do canvas isso travaria os terminais). Saída: JSON { notas, sessoes }.
// Uso: node buscar.mjs "<consulta>"
import { pathToFileURL } from 'node:url';

const KATARINA = 'C:/Users/User/Katarina/lib/';
const consulta = process.argv[2] || '';
const saida = { notas: [], sessoes: [] };
try {
  const vault = await import(pathToFileURL(`${KATARINA}vault.mjs`).href);
  saida.notas = vault.buscar(consulta, { limite: 8 }).map((n) => ({ caminho: n.caminho, trecho: n.trecho.slice(0, 160) }));
} catch (e) { saida.erroNotas = e.message; }
try {
  const indice = await import(pathToFileURL(`${KATARINA}indice.mjs`).href);
  saida.sessoes = indice.buscarSessoes(consulta, { limite: 8 }).map((s) => ({
    id: s.sessao, titulo: s.titulo, inicio: s.inicio, pasta: s.diretorio, trecho: String(s.trecho || '').slice(0, 200),
  }));
} catch (e) { saida.erroSessoes = e.message; }
process.stdout.write(JSON.stringify(saida));
