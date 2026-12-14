// Barra de status das sessões abertas pelo canvas (main.js põe isto no lugar da barra da Katarina via --settings).
// Repassa custo e tokens da sessão ao canvas pela API local e depois mostra a barra original, sem mudar nada.
// Argumento: o comando da barra original, em base64.
const fs = require('fs');
const { spawnSync } = require('child_process');

let entrada = '';
process.stdin.on('data', (d) => { entrada += d; });
process.stdin.on('end', async () => {
  try {
    const d = JSON.parse(entrada);
    const cw = d.context_window || {};
    const uso = cw.current_usage || {};
    const arquivo = process.env.KATARINA_CANVAS_API || 'C:\\Users\\User\\Katarina\\dados\\canvas.json';
    const api = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    await fetch(`http://127.0.0.1:${api.porta}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Katarina-Token': api.token },
      body: JSON.stringify({
        sessionId: d.session_id,
        custo: d.cost?.total_cost_usd ?? null,
        entrada: cw.total_input_tokens ?? null,
        saida: cw.total_output_tokens ?? null,
        contexto: (uso.input_tokens || 0) + (uso.cache_creation_input_tokens || 0) + (uso.cache_read_input_tokens || 0),
        limite: cw.context_window_size ?? null,
      }),
      signal: AbortSignal.timeout(500),
    });
  } catch {
    // Canvas fechado ou formato inesperado: a barra original aparece do mesmo jeito.
  }
  const original = process.argv[2] ? Buffer.from(process.argv[2], 'base64').toString('utf8') : '';
  if (!original) return;
  const r = spawnSync(original, { input: entrada, shell: true, encoding: 'utf8', windowsHide: true });
  process.stdout.write(r.stdout || '');
});
