// Hook "Notification" do Claude Code nas sessões abertas pelo canvas (main.js passa --settings com ele).
// O Claude chama quando para pedindo permissão ou esperando resposta; isto avisa o canvas pela API local.
const fs = require('fs');

let entrada = '';
process.stdin.on('data', (d) => { entrada += d; });
process.stdin.on('end', async () => {
  try {
    const arquivo = process.env.KATARINA_CANVAS_API || 'C:\\Users\\User\\Katarina\\dados\\canvas.json';
    const api = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    const ev = JSON.parse(entrada);
    await fetch(`http://127.0.0.1:${api.porta}/evento`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Katarina-Token': api.token },
      body: JSON.stringify({ sessionId: ev.session_id, mensagem: ev.message, notificacao: ev.notification_type }),
    });
  } catch {
    // Canvas fechado ou entrada inesperada: o hook nunca deve atrapalhar a sessão.
  }
});
