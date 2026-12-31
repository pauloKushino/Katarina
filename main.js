// Processo principal: janela, terminais reais (node-pty) e observação das sessões do Claude Code.
const { app, BrowserWindow, ipcMain, shell, Notification, clipboard, nativeTheme, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const pty = require('@lydell/node-pty');
const conversa = require('./conversa.js');
const midia = require('./midia.js');
const renders = require('./renders.js');
const agentes = require('./agentes.js');
const destino = require('./destino.js');
const permissoes = require('./permissao.js');

const KATARINA_DIR = 'C:\\Users\\User\\Katarina';
const VAULT = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(KATARINA_DIR, 'config.json'), 'utf8')).vault; } catch { return null; }
})();

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const SESSOES_DIR = path.join(CLAUDE_DIR, 'sessions');
const PROJETOS_DIR = path.join(CLAUDE_DIR, 'projects');
const AGENTES_DIR = path.join(CLAUDE_DIR, 'agents');
// O modo de teste (KC_TESTE) roda isolado: outras portas, outro perfil do Chrome e outro arquivo de API,
// para poder testar com o canvas do usuário aberto.
const TESTE = Boolean(process.env.KC_TESTE);
// KC_TEMA=light|dark força o modo de cor do sistema (para testar os dois temas sem mexer no Windows).
if (process.env.KC_TEMA) nativeTheme.themeSource = process.env.KC_TEMA;
const PASTA_RENDERS = TESTE ? path.join(os.tmpdir(), 'katarina-canvas-teste-renders') : path.join(KATARINA_DIR, 'dados', 'renders');
// Perfis do Chrome: o do espaço Geral (o mesmo do MCP "navegador" fora do canvas) e um por projeto.
const PERFIL_GERAL = TESTE ? path.join(os.tmpdir(), 'katarina-canvas-teste-chrome') : 'C:\\Users\\User\\Katarina\\dados\\navegador';
const PERFIS_PROJETOS = TESTE ? path.join(os.tmpdir(), 'katarina-canvas-teste-chrome-espacos') : 'C:\\Users\\User\\Katarina\\dados\\navegador-espacos';

let janela = null;
// id do nó -> { proc, pid, criadoEm, sessao, pastaSessao, agentes: Map }
const terminais = new Map();
// pid de um claude.exe -> id do nó dono (null = não é nosso)
const donoPorPid = new Map();
let consultandoProcessos = false;

function enviar(canal, ...args) {
  if (process.env.KC_TESTE && canal !== 'pty:dados' && canal !== 'nav:quadro') console.log('[evento]', canal, JSON.stringify(args).slice(0, 200));
  if (janela && !janela.isDestroyed()) janela.webContents.send(canal, ...args);
}

function ambienteLimpo(espaco) {
  const env = { ...process.env, COLORTERM: 'truecolor' };
  // Se o canvas foi aberto de dentro de uma sessão do Claude Code, não deixe isso vazar para as sessões novas.
  for (const k of [
    'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID',
    'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SSE_PORT',
    'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'ELECTRON_RUN_AS_NODE',
  ]) delete env[k];
  // O MCP "navegador" da Katarina (mcp/navegador.mjs) lê isto e usa o Chrome do espaço do terminal
  // (que acorda, se estava hibernando: a sessão nova pode precisar dele).
  const navegador = navegadorDe(espaco);
  navegador.acordar();
  env.KATARINA_CANVAS_CDP = navegador.url;
  // aviso.js e a ferramenta canvas_abrir_sessao acham a API do canvas por aqui.
  env.KATARINA_CANVAS_API = ARQUIVO_API;
  if (TESTE) env.KATARINA_TESTE = '1';
  return env;
}

// ---------- Terminais ----------

ipcMain.handle('pty:criar', (_e, { id, espaco, cwd, cols, rows, comando, promptInicial, retomar, agente }) => {
  if (terminais.has(id)) return terminais.get(id).proc.pid;
  const args = ['-NoLogo', '-NoExit'];
  // KC_TESTE_SEM_CLAUDE: testes da interface com terminais só de PowerShell (sem gastar sessões).
  if (comando === 'claude') comando = process.env.KC_TESTE_SEM_CLAUDE ? null : comandoClaude(cwd, retomar, agente);
  if (comando) args.push('-Command', comando);
  const proc = pty.spawn('powershell.exe', args, {
    name: 'xterm-256color',
    cols: cols || 100,
    rows: rows || 30,
    cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
    env: ambienteLimpo(espaco),
  });
  // promptInicial: digitado no claude assim que a sessão dele aparecer (ver atualizarSessoes).
  const t = { proc, espaco, criadoEm: Date.now(), sessao: null, pastaSessao: null, agentes: new Map(), promptInicial, agente };
  terminais.set(id, t);
  proc.onData((d) => enviar('pty:dados', id, d));
  proc.onExit(() => {
    if (terminais.get(id) !== t) return; // já foi fechado pelo canvas (pty:matar)
    terminais.delete(id);
    encerrarAgentes(id, t);
    if (t.aviso) enviar('sessao:aviso', id, null); // não deixa o selo "esperando" preso
    enviar('pty:fim', id);
  });
  return proc.pid;
});

ipcMain.on('pty:escrever', (_e, id, dados) => {
  const t = terminais.get(id);
  if (!t) return;
  t.proc.write(dados);
  // O usuário mexeu no terminal: já está atendendo. Respostas automáticas do terminal (foco ganho/perdido,
  // posição do cursor, identificação) também passam por aqui e não contam.
  if (t.aviso && !RESPOSTA_DO_TERMINAL.test(dados)) {
    if (process.env.KC_TESTE) console.log('[teste] aviso limpo por entrada', JSON.stringify(dados));
    definirAviso(id, null);
  }
});

// Foco (CSI I/O), posição do cursor (CSI n;m R), identificação (CSI ? … c / CSI > … c), modos (CSI ? n;m $y),
// teclado (CSI ? n u), cores e afins (OSC … BEL/ST) e versão (DCS … ST).
const RESPOSTA_DO_TERMINAL = /^(\x1b\[[IO]|\x1b\[\d+;\d+R|\x1b\[[?>][\d;]*c|\x1b\[\??[\d;]*\$y|\x1b\[\?[\d;]*u|\x1b\][\s\S]*?(\x07|\x1b\\)|\x1bP[\s\S]*?\x1b\\)+$/;

// ---------- Sessão esperando o usuário ----------
// "permissao": o claude parou pedindo permissão ou resposta (hook Notification, via aviso.js).
// "vez": terminou o turno e espera o próximo pedido. Some quando o usuário digita no terminal.

// Dois arquivos de configurações para o claude do canvas (passados com --settings):
// - hooks-claude.json: só o hook de "Notification" (aviso de sessão esperando o usuário, ver aviso.js);
// - katarina-fora.json: o mesmo + hooks, permissões e env da Katarina, para quando a sessão roda fora da pasta dela.
const arquivoHooks = () => path.join(app.getPath('userData'), 'hooks-claude.json');
const arquivoKatarinaFora = () => path.join(app.getPath('userData'), 'katarina-fora.json');

function escreverArquivoHooks() {
  const script = (nome) => path.join(__dirname, nome).replace(/\\/g, '/');
  const aviso = { hooks: [{ type: 'command', command: `node "${script('aviso.js')}"` }] };
  let dela = {};
  try { dela = JSON.parse(fs.readFileSync(path.join(KATARINA_DIR, '.claude', 'settings.json'), 'utf8')); } catch {}
  // A barra de status passa por status.js (custo e tokens para o canvas) e depois mostra a da Katarina.
  const original = dela.statusLine?.command || '';
  const statusLine = {
    type: 'command',
    command: `node "${script('status.js')}" ${Buffer.from(original).toString('base64')}`,
    refreshInterval: dela.statusLine?.refreshInterval || 3,
  };
  try { fs.writeFileSync(arquivoHooks(), JSON.stringify({ statusLine, hooks: { Notification: [aviso] } }, null, 2)); } catch {}
  const fora = {
    env: dela.env,
    permissions: dela.permissions,
    statusLine,
    hooks: { ...dela.hooks, Notification: [...(dela.hooks?.Notification || []), aviso] },
  };
  try { fs.writeFileSync(arquivoKatarinaFora(), JSON.stringify(fora, null, 2)); } catch {}
}

// Na pasta da Katarina o claude já carrega tudo dela (CLAUDE.md, .mcp.json, .claude/settings.json).
// Em outra pasta (projeto), leva junto: instruções, ferramentas (MCP), hooks e permissões dela.
// retomar: sessionId da conversa que o terminal tinha antes de o canvas fechar. Só retoma se a conversa ainda
// existir (o claude sairia com erro); o id é conferido no formato para não virar parte do comando.
// agente: a conversa é direto com ele (só nomes que existem em ~/.claude/agents).
function comandoClaude(cwd, retomar, agente) {
  const partes = ['claude'];
  if (agente && agentes.existe(AGENTES_DIR, agente)) partes.push(`--agent ${agente}`);
  if (/^[0-9a-f-]{36}$/i.test(retomar || '') && fs.existsSync(`${acharPastaSessao(retomar)}.jsonl`)) partes.push(`--resume ${retomar}`);
  const naPastaDela = cwd && path.resolve(cwd).toLowerCase() === path.resolve(KATARINA_DIR).toLowerCase();
  if (naPastaDela) return [...partes, `--settings '${arquivoHooks()}'`].join(' ');
  return [
    ...partes,
    `--settings '${arquivoKatarinaFora()}'`,
    `--mcp-config '${path.join(KATARINA_DIR, '.mcp.json')}'`,
    `--append-system-prompt-file '${path.join(KATARINA_DIR, 'CLAUDE.md')}'`,
  ].join(' ');
}

// Evento do hook Notification (aviso.js). Devolve o id do terminal da sessão, se ela estiver no canvas.
function receberEvento(p) {
  const id = [...terminais].find(([, t]) => t.sessao?.sessionId === p.sessionId)?.[0];
  const permissao = p.notificacao === 'permission_prompt' || /permission|permiss/i.test(p.mensagem || '');
  registrarAviso('evento', p.notificacao || '-', id ? 'terminal' : 'sem-terminal', JSON.stringify(String(p.mensagem || '').slice(0, 120)));
  // O "esperando sua resposta" (idle_prompt) chega ~60s depois e não pode rebaixar um pedido de permissão
  // ainda aberto: isso cancelaria o aviso no Telegram. Só o usuário digitando limpa a permissão.
  const rebaixaria = !permissao && terminais.get(id)?.aviso?.tipo === 'permissao';
  if (id && permissao) {
    atualizarAgentes(); // o comando que pediu já está na transcrição: lê antes de anotar o que está pendente
    permissoes.abrir(terminais.get(id));
  }
  if (id && !rebaixaria) definirAviso(id, { tipo: permissao ? 'permissao' : 'vez', mensagem: String(p.mensagem || '').slice(0, 200) });
  return id;
}

function definirAviso(id, aviso) {
  const t = terminais.get(id);
  if (!t || JSON.stringify(t.aviso || null) === JSON.stringify(aviso)) return;
  t.aviso = aviso;
  if (aviso?.tipo !== 'permissao') t.permissao = null;
  enviar('sessao:aviso', id, aviso);
  avisarForaDoCanvas(id, t, aviso);
}

// O pedido se resolveu sem o usuário (ver permissao.js): some o "precisa de você" e, com ele, o aviso de 3 minutos.
function permissaoResolvida(id, t, prova) {
  if (terminais.get(id) !== t || t.aviso?.tipo !== 'permissao') return;
  registrarAviso('permissão resolvida sozinha', nomeDaSessao(t), prova);
  definirAviso(id, t.sessao?.status === 'idle' ? { tipo: 'vez' } : null);
}
const lerMenu = async (id) => { const linhas = await lerTela(id, 30); return linhas ? opcoesDePermissao(linhas).length > 0 : null; };
let conferindoPermissoes = false;
async function conferirPermissoes() {
  if (conferindoPermissoes) return;
  conferindoPermissoes = true;
  try {
    for (const [id, t] of [...terminais]) {
      if (t.aviso?.tipo !== 'permissao') continue;
      if (permissoes.respondida(t)) { permissaoResolvida(id, t, 'a ferramenta já teve resultado'); continue; }
      const p = t.permissao;
      const menu = await lerMenu(id);
      if (p === t.permissao && permissoes.olharMenu(t, menu)) permissaoResolvida(id, t, 'o menu sumiu da tela');
    }
  } finally { conferindoPermissoes = false; }
}

// ---------- Aviso fora do canvas ----------
// Com o canvas fora de foco: notificação do Windows (clicar leva direto à sessão). Se uma sessão fica
// "precisa de você" por 3 minutos sem resposta, avisa também no Telegram (uma vez por espera).
const TELEGRAM_DEPOIS = Number(process.env.KC_TELEGRAM_MS) || 3 * 60 * 1000;
const avisosDeTeste = []; // no modo de teste, o que seria notificado (Windows/Telegram) fica aqui

// Registro dos eventos do hook e dos envios ao Telegram, para saber o que chegou (o console não aparece no app).
function registrarAviso(...partes) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'avisos.log'), `${new Date().toISOString()} ${partes.join(' ')}\n`);
  } catch {}
}

function nomeDaSessao(t) {
  const espaco = t.espaco === 'geral' || !t.espaco ? 'Geral' : lerEspacos().espacos[t.espaco]?.nome || t.espaco.replace(/^p:/, '');
  return `${espaco}${t.sessao?.nome ? ` (${t.sessao.nome})` : ''}`;
}

function avisarForaDoCanvas(id, t, aviso) {
  clearTimeout(t.timerTelegram);
  if (!aviso) return;
  const foraDeFoco = !janela || janela.isDestroyed() || !janela.isFocused();
  if (foraDeFoco) {
    const titulo = aviso.tipo === 'permissao' ? 'A Katarina precisa de você' : 'A Katarina terminou';
    const corpo = `${nomeDaSessao(t)}${aviso.mensagem ? `: ${aviso.mensagem}` : aviso.tipo === 'vez' ? ': sua vez' : ''}`;
    if (TESTE) avisosDeTeste.push({ canal: 'windows', titulo, corpo });
    else if (Notification.isSupported()) {
      const n = new Notification({ title: titulo, body: corpo, icon: path.join(__dirname, 'icone.png') });
      n.on('click', () => focarSessao(id));
      n.show();
    }
  }
  if (aviso.tipo !== 'permissao') return;
  t.timerTelegram = setTimeout(async () => {
    if (terminais.get(id) !== t || t.aviso?.tipo !== 'permissao' || janela?.isFocused()) return;
    // Última conferência: o menu ainda está aberto? Se nunca apareceu um na tela (pergunta em outro formato), avisa.
    atualizarAgentes();
    const linhas = await lerTela(id, 30);
    if (terminais.get(id) !== t || t.aviso?.tipo !== 'permissao') return;
    const semMenu = linhas && !opcoesDePermissao(linhas).length;
    if (permissoes.respondida(t) || (semMenu && t.permissao?.menuVisto)) { permissaoResolvida(id, t, 'conferido antes de avisar'); return; }
    const pedido = trechoDoPedido(linhas);
    const texto = `⏳ **${nomeDaSessao(t)}** está esperando você há ${Math.round(TELEGRAM_DEPOIS / 60000)} min no Katarina Canvas (sessão \`${codigoDe(id)}\`)${t.aviso.mensagem ? `:\n${t.aviso.mensagem}` : '.'}`
      + (pedido ? `\n\n${pedido}` : '')
      + '\n\nResponda aqui: **permitir**, **permitir sempre**, **negar** ou o que quer dizer à sessão.';
    if (TESTE) {
  // Janela coberta deixaria de desenhar: prints e animações falhariam só porque o PC está em uso.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); avisosDeTeste.push({ canal: 'telegram', texto }); return; }
    try {
      const { telegram } = await katarina();
      await telegram.enviar(texto); // sem configuração, ele mesmo lança dizendo o que falta
      registrarAviso('telegram enviado', nomeDaSessao(t));
    } catch (e) {
      registrarAviso('telegram falhou', e.message);
    }
  }, TELEGRAM_DEPOIS);
}

// Traz a janela e leva a tela até a sessão (clique na notificação, atalho "próxima sessão esperando").
function focarSessao(id) {
  if (!janela || janela.isDestroyed()) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
  enviar('sessao:focar', id, terminais.get(id)?.espaco || 'geral');
}
ipcMain.on('pty:redimensionar', (_e, id, cols, rows) => {
  if (cols > 0 && rows > 0) {
    try { terminais.get(id)?.proc.resize(cols, rows); } catch {}
  }
});
ipcMain.on('pty:matar', (_e, id) => {
  const t = terminais.get(id);
  if (!t) return;
  terminais.delete(id);
  try { t.proc.kill(); } catch {}
  if (t.aviso) enviar('sessao:aviso', id, null);
});

// ---------- Qual sessão do Claude roda em cada terminal ----------

function lerJson(arquivo) {
  try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { return null; }
}

function listarSessoesAbertas() {
  let nomes = [];
  try { nomes = fs.readdirSync(SESSOES_DIR); } catch { return []; }
  return nomes
    .filter((n) => /^\d+\.json$/.test(n))
    .map((n) => lerJson(path.join(SESSOES_DIR, n)))
    .filter((s) => s && s.pid && s.sessionId);
}

// pid -> pid do pai, de todos os processos da máquina (null se a consulta falhar).
function arvoreDeProcessos() {
  return new Promise((resolve) => execFile(
    'powershell.exe',
    ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress'],
    { maxBuffer: 16 * 1024 * 1024, windowsHide: true },
    (erro, saida) => {
      try { resolve(erro ? null : new Map(JSON.parse(saida).map((p) => [p.ProcessId, p.ParentProcessId]))); } catch { resolve(null); }
    }
  ));
}

// Id do terminal do canvas em cuja árvore o processo roda (o claude.exe é neto do PowerShell: powershell -> cmd -> claude).
function terminalAncestral(pai, pid) {
  // proc.pid é preenchido pelo ConPTY só depois do spawn: leia na hora, nunca o valor guardado.
  const idPorPtyPid = new Map([...terminais].map(([id, t]) => [t.proc.pid, id]));
  let atual = pid;
  for (let i = 0; i < 12 && atual; i++) {
    atual = pai.get(atual);
    if (idPorPtyPid.has(atual)) return idPorPtyPid.get(atual);
  }
  return null;
}

async function mapearDonos(pids) {
  if (consultandoProcessos || pids.length === 0) return;
  consultandoProcessos = true;
  const pai = await arvoreDeProcessos();
  consultandoProcessos = false;
  if (!pai) return;
  const algumSemPid = [...terminais.values()].some((t) => !t.proc.pid);
  for (const pid of pids) {
    const dono = terminalAncestral(pai, pid);
    // Sem dono enquanto um terminal ainda não tem pid pode ser engano: tenta de novo na próxima volta.
    if (dono || !algumSemPid) donoPorPid.set(pid, dono);
    if (process.env.KC_TESTE) console.log('[teste] pid', pid, '-> dono', dono);
  }
}

function encerrarAgentes(id, t) {
  for (const ag of t.agentes.values()) if (ag.status === 'rodando') { ag.status = 'encerrado'; enviar('agente:status', id, ag.id, 'encerrado'); }
}

function atualizarSessoes() {
  const abertas = listarSessoesAbertas();
  // Esquece processos que já fecharam (o Windows reaproveita pids).
  const vivos = new Set(abertas.map((s) => s.pid));
  for (const pid of donoPorPid.keys()) if (!vivos.has(pid)) donoPorPid.delete(pid);
  const desconhecidos = abertas.map((s) => s.pid).filter((pid) => !donoPorPid.has(pid));
  mapearDonos(desconhecidos);

  for (const [id, t] of terminais) {
    if (t.simulada) continue; // a bateria de testes faz de conta que há uma sessão aqui
    // Se o usuário saiu e abriu o claude de novo no mesmo terminal, vale a mais recente.
    const minhas = abertas.filter((s) => donoPorPid.get(s.pid) === id).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    const s = minhas[0] || null;
    const antes = t.sessao;
    const info = s ? { sessionId: s.sessionId, nome: s.name, status: s.status, cwd: s.cwd } : null;
    // Conversa trocada ou encerrada: os subagentes dela não rodam mais. Sem sessão, espera 3 voltas (o arquivo pode ter
    // sido lido no meio de uma gravação).
    t.semSessao = info ? 0 : (t.semSessao || 0) + 1;
    if (t.semSessao >= 3) encerrarAgentes(id, t);
    if (info && t.ultimaSessao && t.ultimaSessao !== info.sessionId) { encerrarAgentes(id, t); t.agentes.clear(); t.pendentes?.clear(); }
    if (info) t.ultimaSessao = info.sessionId;
    if (JSON.stringify(antes) !== JSON.stringify(info)) {
      const mesma = antes && info && antes.sessionId === info.sessionId;
      if (mesma && antes.status === 'busy' && info.status === 'idle' && t.aviso?.tipo !== 'permissao') definirAviso(id, { tipo: 'vez' });
      if (info?.status === 'busy' && t.aviso?.tipo === 'vez') definirAviso(id, null);
      if (!antes || !info || antes.sessionId !== info.sessionId) {
        t.pastaSessao = null;
      }
      t.sessao = info;
      enviar('sessao:status', id, info);
      if (info && t.promptInicial) digitarPromptInicial(t);
    }
  }
}

// Digita o prompt na tela do claude (como colar e dar Enter), em vez de passá-lo como argumento:
// o claude.cmd passa pelo cmd.exe, que interpretaria & | < > ^ % do texto.
function digitarPromptInicial(t) {
  const texto = t.promptInicial;
  t.promptInicial = null;
  const escrever = (dados) => {
    if (![...terminais.values()].includes(t)) return; // fechado nesse meio-tempo
    try { t.proc.write(dados); } catch {}
  };
  setTimeout(() => {
    // Colagem "entre colchetes": quebras de linha não enviam a mensagem antes da hora.
    escrever(`\x1b[200~${texto}\x1b[201~`);
    setTimeout(() => escrever('\r'), 800);
  }, 2500);
}

// ---------- Chat ----------
// O chat do bloco lê a transcrição e escreve no terminal da mesma sessão (que segue rodando, escondido).

ipcMain.handle('conversa:ler', (_e, id) => {
  const t = terminais.get(id);
  const pasta = t?.sessao && (t.pastaSessao || acharPastaSessao(t.sessao.sessionId));
  return pasta ? conversa.lerConversa(`${pasta}.jsonl`, t.sessao.cwd) : [];
});

// Só envia com o campo de texto do Claude livre: num menu, o texto viraria a escolha de uma opção.
ipcMain.handle('conversa:enviar', async (_e, id, bruto) => {
  const t = terminais.get(id);
  if (!t) return { erro: 'Esta conversa já foi fechada.' };
  if (!t.sessao) return { erro: 'A Katarina ainda está abrindo. Tente de novo em alguns segundos.' };
  if (t.pergunta) return { erro: 'Ela fez uma pergunta. Responda no terminal primeiro.' };
  if (opcoesDePermissao(await lerTela(id, 30)).length) return { erro: 'Ela está pedindo uma permissão. Responda antes de escrever.' };
  // Sem caracteres de controle: um Esc no meio do texto seria um comando para o terminal.
  const texto = String(bruto || '').replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ').trim();
  if (!texto) return { erro: 'Mensagem vazia.' };
  // Várias linhas vão como colagem (senão cada quebra enviaria um pedaço).
  t.proc.write(texto.includes('\n') ? `\x1b[200~${texto}\x1b[201~` : texto);
  await new Promise((ok) => setTimeout(ok, texto.length > 400 || texto.includes('\n') ? 700 : 250));
  if (terminais.get(id) !== t) return { erro: 'A conversa fechou antes do envio.' };
  t.proc.write('\r');
  if (t.aviso) definirAviso(id, null);
  return { ok: true };
});
ipcMain.handle('conversa:permissao', async (_e, id) => {
  const linhas = await lerTela(id, 30);
  return { pedido: trechoDoPedido(linhas), opcoes: opcoesDePermissao(linhas) };
});
ipcMain.handle('conversa:decidir', (_e, id, resposta) => responderSessao({ sessao: id, resposta }));
ipcMain.on('conversa:parar', (_e, id) => { const t = terminais.get(id); if (t?.sessao?.status === 'busy') t.proc.write('\x1b'); });

// ---------- Subagentes ----------

// <projeto>/<sessionId> (pasta dos subagentes; pode ainda não existir) ao lado de <projeto>/<sessionId>.jsonl.
function acharPastaSessao(sessionId) {
  let projetos = [];
  try { projetos = fs.readdirSync(PROJETOS_DIR); } catch { return null; }
  for (const p of projetos) {
    const pasta = path.join(PROJETOS_DIR, p, sessionId);
    if (fs.existsSync(`${pasta}.jsonl`) || fs.existsSync(pasta)) return pasta;
  }
  return null;
}

const usaNavegador = (nomeFerramenta) => nomeFerramenta?.startsWith('mcp__navegador__');

// Conversa principal ao vivo: itens do chat, vídeos e imagens que ela mostrou, uso do navegador e arquivos mexidos.
// Começa do fim: o histórico o chat pede à parte (conversa:ler).
function acompanharPrincipal(idTerm, t) {
  if (!t.principal) {
    const arquivo = `${t.pastaSessao}.jsonl`;
    let tam = 0;
    try {
      const st = fs.statSync(arquivo);
      // Conversa nova: o arquivo nasce já com a primeira mensagem dentro, e ela precisa aparecer.
      tam = st.birthtimeMs >= t.criadoEm ? 0 : st.size;
    } catch { return; }
    t.principal = { arquivo, offset: tam, resto: null };
  }
  for (const linha of lerNovasLinhas(t.principal)) {
    let r;
    try { r = JSON.parse(linha); } catch { continue; }
    permissoes.anotar(t, r);
    const itens = conversa.itensDaLinha(r, t.sessao?.cwd);
    if (itens.length) enviar('conversa:itens', idTerm, itens);
    for (const i of itens) {
      if (i.tipo === 'pergunta') t.pergunta = i.ref;
      else if (i.tipo === 'respondida' && i.de === t.pergunta) t.pergunta = null;
      else if (i.tipo === 'kat') for (const m of i.midias || []) enviar('midia:nova', idTerm, midia.info(m));
    }
    if (r.type !== 'assistant' || !Array.isArray(r.message?.content)) continue;
    if (r.message.content.some((c) => c.type === 'tool_use' && usaNavegador(c.name))) enviar('navegador:uso', idTerm, null);
    for (const c of r.message.content) anotarArquivo(idTerm, t, c);
  }
}

// Arquivos que a sessão (ou um subagente dela) criou ou editou desde que o canvas começou a acompanhá-la.
const FERRAMENTAS_DE_ARQUIVO = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
function anotarArquivo(idTerm, t, c) {
  if (c?.type !== 'tool_use' || !FERRAMENTAS_DE_ARQUIVO.has(c.name)) return;
  const arquivo = c.input?.file_path || c.input?.notebook_path;
  if (typeof arquivo !== 'string' || !arquivo) return;
  t.arquivos ||= new Set();
  const antes = t.arquivos.size;
  t.arquivos.add(path.resolve(t.sessao?.cwd || '', arquivo));
  if (t.arquivos.size !== antes) enviar('sessao:arquivos', idTerm, [...t.arquivos]);
}

function resumirEntrada(input) {
  if (!input || typeof input !== 'object') return '';
  const v = input.description || input.command || input.file_path || input.pattern || input.path || input.url || input.query || input.prompt;
  const txt = typeof v === 'string' ? v : JSON.stringify(input);
  return txt.replace(/\s+/g, ' ').slice(0, 120);
}

// Linhas completas que chegaram desde a última leitura. O resto (linha ainda incompleta) fica guardado em
// bytes: decodificar antes poderia partir uma letra acentuada (2 bytes em UTF-8) ao meio.
function lerNovasLinhas(ag) {
  let fd;
  try {
    const tam = fs.statSync(ag.arquivo).size;
    if (tam <= ag.offset) return [];
    fd = fs.openSync(ag.arquivo, 'r');
    const novo = Buffer.alloc(tam - ag.offset);
    fs.readSync(fd, novo, 0, novo.length, ag.offset);
    ag.offset = tam;
    const buf = ag.resto?.length ? Buffer.concat([ag.resto, novo]) : novo;
    const fim = buf.lastIndexOf(0x0a);
    ag.resto = buf.subarray(fim + 1);
    if (fim < 0) return [];
    return buf.subarray(0, fim).toString('utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function processarLinha(idTerm, ag, linha) {
  let r;
  try { r = JSON.parse(linha); } catch { return; }
  const donoDaLinha = terminais.get(idTerm);
  if (donoDaLinha) permissoes.anotar(donoDaLinha, r);
  const msg = r.message;
  if (!msg) return;
  if (r.type === 'user' && typeof msg.content === 'string') {
    // Primeira mensagem = a tarefa. Uma mensagem nova depois = o subagente foi retomado.
    ag.entregou = false;
    if (!ag.titulo) {
      ag.titulo = msg.content.trim().split('\n')[0].slice(0, 90);
      enviar('agente:info', idTerm, ag.id, { titulo: ag.titulo });
    }
    return;
  }
  if (r.type === 'assistant' && Array.isArray(msg.content)) {
    let usouFerramenta = false;
    for (const c of msg.content) {
      if (c.type === 'text' && c.text?.trim()) {
        enviar('agente:evento', idTerm, ag.id, { tipo: 'texto', texto: c.text.trim().slice(0, 400) });
      } else if (c.type === 'tool_use' && c.name === 'SubagentHandback') {
        // É assim que o subagente entrega o resultado e encerra.
        const texto = String(c.input?.message || '').trim();
        if (texto) enviar('agente:evento', idTerm, ag.id, { tipo: 'texto', texto: texto.slice(0, 400) });
        ag.entregou = true;
      } else if (c.type === 'tool_use') {
        usouFerramenta = true;
        if (usaNavegador(c.name)) enviar('navegador:uso', idTerm, ag.id);
        const dono = terminais.get(idTerm);
        if (dono) anotarArquivo(idTerm, dono, c);
        enviar('agente:evento', idTerm, ag.id, { tipo: 'ferramenta', texto: `${c.name}  ${resumirEntrada(c.input)}` });
      }
    }
    ag.terminou = !usouFerramenta && msg.stop_reason === 'end_turn';
  } else if (r.type === 'user' && Array.isArray(msg.content)) {
    // resultado de ferramenta: o agente continua trabalhando
    ag.terminou = msg.content.some((c) => c.type === 'text' && /^\[Request interrupted/.test(c.text || ''));
    for (const c of msg.content) {
      if (c.type === 'tool_result' && c.is_error) enviar('agente:evento', idTerm, ag.id, { tipo: 'erro', texto: 'ferramenta falhou' });
    }
  }
}

// O Claude Code marca "finished" no .meta.json quando o subagente acaba. Se a transcrição andou depois disso, ele foi
// retomado e a marca é velha.
function acabou(arquivoMeta, mtime) {
  if (!lerJson(arquivoMeta)?.finished) return false;
  try { return fs.statSync(arquivoMeta).mtimeMs >= mtime - 2000; } catch { return false; }
}

// Para o mapa: subagentes rodando e conversas abertas direto com um agente, só das sessões vivas.
function agentesAtivos() {
  const lista = [];
  for (const [no, t] of terminais) {
    if (!t.sessao) continue;
    const espaco = t.espaco || 'geral';
    if (t.agente) lista.push({ id: no, tipo: t.agente, no, espaco, trabalhando: t.sessao.status === 'busy' });
    for (const ag of t.agentes.values()) {
      if (ag.status === 'rodando') lista.push({ id: `${no}:${ag.id}`, tipo: ag.tipo, titulo: ag.titulo, no: `ag:${no}:${ag.id}`, espaco, trabalhando: true, ultimo: ag.ultimo });
    }
  }
  return lista;
}
let ativosAntes = '[]';
function avisarAtivos() {
  const lista = agentesAtivos();
  // A hora da última novidade muda a cada segundo: para avisar a tela basta o minuto.
  const agora = JSON.stringify(lista.map((a) => ({ ...a, ultimo: a.ultimo && Math.floor(a.ultimo / 60000) })));
  if (agora === ativosAntes) return;
  ativosAntes = agora;
  enviar('agentes:ativos', lista);
}
ipcMain.handle('agentes:listar', () => agentes.listar(AGENTES_DIR));
ipcMain.handle('agentes:ativos', () => agentesAtivos());

function atualizarAgentes() {
  for (const [idTerm, t] of terminais) {
    if (!t.sessao) continue;
    if (!t.pastaSessao) {
      t.pastaSessao = acharPastaSessao(t.sessao.sessionId);
      t.principal = null;
    }
    if (!t.pastaSessao) continue;
    acompanharPrincipal(idTerm, t);
    const pastaSub = path.join(t.pastaSessao, 'subagents');
    let arquivos = [];
    try { arquivos = fs.readdirSync(pastaSub); } catch { continue; }

    for (const nome of arquivos) {
      const m = nome.match(/^agent-(.+)\.jsonl$/);
      if (!m) continue;
      const id = m[1];
      let ag = t.agentes.get(id);
      if (!ag) {
        const arquivo = path.join(pastaSub, nome);
        let st;
        try { st = fs.statSync(arquivo); } catch { continue; }
        // Ao retomar uma sessão antiga, ignora os subagentes que já tinham terminado antes do canvas abrir.
        const ignorado = st.mtimeMs < t.criadoEm - 2000;
        ag = { id, arquivo, offset: 0, resto: null, titulo: null, tipo: null, terminou: false, status: null, ignorado };
        t.agentes.set(id, ag);
        if (ignorado) continue;
        const meta = lerJson(path.join(pastaSub, `agent-${id}.meta.json`));
        ag.tipo = meta?.agentType || 'subagente';
        enviar('agente:novo', idTerm, { id, tipo: ag.tipo, profundidade: meta?.spawnDepth || 1 });
      }
      if (ag.ignorado) continue;
      for (const linha of lerNovasLinhas(ag)) processarLinha(idTerm, ag, linha);

      let mtime = 0;
      try { mtime = fs.statSync(ag.arquivo).mtimeMs; } catch {}
      const parado = Date.now() - mtime > 4000;
      ag.ultimo = mtime;
      const status = parado && (ag.entregou || ag.terminou || acabou(path.join(pastaSub, `agent-${id}.meta.json`), mtime)) ? 'concluido' : 'rodando';
      if (status !== ag.status) {
        ag.status = status;
        enviar('agente:status', idTerm, id, status);
      }
    }
  }
}

// ---------- Navegador: um Chrome por espaço de trabalho ----------
// Cada espaço (projeto) tem o seu Chrome sem janela, com porta de controle (CDP) e perfil próprios. O MCP
// "navegador" de cada terminal recebe a porta do Chrome do espaço dele: a Katarina de um projeto não vê nem
// mexe nas abas de outro, mesmo com os dois trabalhando ao mesmo tempo. Ao abrir, o Chrome de um projeto
// recebe os logins (cookies) do Chrome do espaço Geral. O canvas transmite a tela só do espaço visível e
// repassa mouse e teclado para ele.

const LARGURA_PAGINA = 1366;
// A janela do Chrome é maior que a área da página (bordas invisíveis do headless, ~16x95 px). Medida uma
// vez: tamanho da janela menos o tamanho real dos quadros.
let folga = null;
let saindo = false;
const navegadores = new Map(); // espaço -> Navegador
const arquivoAbas = () => path.join(app.getPath('userData'), 'abas.json');
let abasPorEspaco = null;

function acharChrome() {
  return [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'),
  ].find((p) => fs.existsSync(p));
}

// { <espaço>: { urls, atual } }
function lerAbasSalvas() {
  if (!abasPorEspaco) {
    let a;
    try { a = JSON.parse(fs.readFileSync(arquivoAbas(), 'utf8')); } catch { a = {}; }
    abasPorEspaco = Array.isArray(a.urls) ? { geral: a } : a; // formato antigo: só um espaço
  }
  return abasPorEspaco;
}

function gravarAbasSalvas() {
  try { fs.writeFileSync(arquivoAbas(), JSON.stringify(abasPorEspaco)); } catch {}
}

// Chamada a um método do navegador inteiro (Browser.*, Storage.*), pela conexão do browser e não de uma aba.
async function chamarBrowser(url, chamadas) {
  let ws;
  try {
    const versao = await (await fetch(`${url}/json/version`)).json();
    ws = new WebSocket(versao.webSocketDebuggerUrl);
    await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = erro; });
    let seq = 0;
    const chamar = (method, params) => new Promise((ok) => {
      const id = ++seq;
      ws.addEventListener('message', function h(ev) {
        const m = JSON.parse(ev.data);
        if (m.id !== id) return;
        ws.removeEventListener('message', h);
        ok(m.result || null);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    return await chamadas(chamar);
  } catch {
    return null;
  } finally {
    try { ws?.close(); } catch {}
  }
}

// Roda em cada página da aba conectada: o que a página copia é repassado ao canvas pela função kcCopiar
// (Runtime.addBinding), que grava na área de transferência do Windows.
const SCRIPT_COPIAR = `(() => {
  if (window.__kcCopiar) return;
  window.__kcCopiar = true;
  // A função pode chegar depois deste script (página nova): procura só na hora de copiar.
  const enviar = (t) => { try { if (t && typeof window.kcCopiar === 'function') window.kcCopiar(String(t)); } catch {} };
  const cb = navigator.clipboard;
  if (cb && cb.writeText) {
    const original = cb.writeText.bind(cb);
    cb.writeText = (t) => { enviar(t); return original(t).catch(() => {}); };
  }
  if (cb && cb.write) {
    const original = cb.write.bind(cb);
    cb.write = async (itens) => {
      try { for (const i of itens) if (i.types.includes('text/plain')) enviar(await (await i.getType('text/plain')).text()); } catch {}
      return original(itens).catch(() => {});
    };
  }
  // execCommand('copy') e afins: o evento "copy" chega aqui por último, depois dos da página.
  window.addEventListener('copy', (e) => {
    const definido = e.clipboardData && e.clipboardData.getData('text/plain');
    const a = document.activeElement;
    const campo = a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'password'));
    enviar(definido || (campo ? a.value.slice(a.selectionStart, a.selectionEnd) : String(getSelection())));
  });
})()`;

class Navegador {
  constructor(espaco) {
    this.espaco = espaco;
    const geral = espaco === 'geral';
    const usadas = new Set([...navegadores.values()].map((n) => n.porta));
    let porta = geral ? (TESTE ? 9343 : 9333) : (TESTE ? 9360 : 9350);
    while (!geral && usadas.has(porta)) porta++;
    this.porta = porta;
    this.url = `http://127.0.0.1:${porta}`;
    this.perfil = geral ? PERFIL_GERAL : path.join(PERFIS_PROJETOS, espaco.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase());
    this.chrome = null;
    this.emLogin = false;
    this.quedas = [];
    this.ws = null;
    this.alvo = null;
    this.seq = 0;
    this.respostas = new Map();
    this.abas = new Map();
    this.quadro = null;
    this.estado = 'iniciando';
    this.alturaPagina = 768;
    this.abasRestauradas = false;
    this.loginsCopiados = geral;
    this.ultimaGravacao = '';
    // Durante a restauração as abas carregam e mudam de endereço: não "seguir a ação" nem gravar nesse intervalo.
    this.seguirDepoisDe = 0;
    this.hibernando = false;
    this.vistoEm = Date.now(); // última vez na tela (para hibernar)
    navegadores.set(espaco, this);
    this.iniciarChrome();
    this.timer = setInterval(() => this.atualizar(), 1000);
  }

  get visivel() { return espacoAtivo() === this.espaco; }

  // Na tela de verdade: espaço visível e com o bloco do navegador no canvas.
  get naTela() { return this.visivel && !espacosSemBloco.has(this.espaco); }

  avisar(canal, ...args) { enviar(canal, this.espaco, ...args); }

  mudarEstado(estado) {
    if (this.estado === estado) return;
    this.estado = estado;
    this.avisar('nav:estado', estado);
  }

  iniciarChrome() {
    const exe = acharChrome();
    if (!exe) { this.mudarEstado('sem chrome instalado'); return; }
    const chrome = require('child_process').spawn(exe, [
      `--remote-debugging-port=${this.porta}`,
      `--user-data-dir=${this.perfil}`,
      '--headless=new',
      '--window-size=1366,768',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    this.chrome = chrome;
    const inicio = Date.now();
    chrome.on('exit', () => {
      if (this.chrome === chrome) this.chrome = null;
      if (saindo || this.emLogin || this.hibernando) return;
      // Saiu logo de cara: outro Chrome já usa o perfil (o canvas não consegue subir o dele).
      if (Date.now() - inicio < 3000) {
        this.mudarEstado('perfil em uso: feche o navegador da Katarina aberto fora do canvas e reabra o canvas');
        return;
      }
      // Caiu depois de funcionar: reabre (até 3 vezes em 5 minutos, para não ficar em laço).
      this.quedas = this.quedas.filter((t) => Date.now() - t < 300000).concat(Date.now());
      if (this.quedas.length > 3) {
        this.mudarEstado('o navegador caiu várias vezes; reabra o canvas');
        return;
      }
      this.mudarEstado('iniciando');
      this.abasRestauradas = false; // reabre as abas do espaço
      setTimeout(() => this.iniciarChrome(), 1500);
    });
  }

  // O Google recusa login em Chrome automatizado/headless. Para entrar numa conta: fecha o Chrome do espaço,
  // abre um Chrome comum com o mesmo perfil para o usuário logar e, quando ele fecha a janela, volta ao normal.
  abrirJanelaLogin(url) {
    const exe = acharChrome();
    if (!exe || this.emLogin) return;
    this.emLogin = true;
    this.mudarEstado('login');
    try { this.ws?.close(); } catch {}
    const abrir = () => setTimeout(() => {
      const janelaLogin = require('child_process').spawn(exe, [
        `--user-data-dir=${this.perfil}`, '--no-first-run', '--no-default-browser-check', url,
      ], { stdio: 'ignore' });
      janelaLogin.on('exit', () => setTimeout(() => {
        this.emLogin = false;
        this.abasRestauradas = false;
        this.iniciarChrome();
      }, 1000));
    }, 1000); // espera o perfil ser liberado
    if (this.chrome) {
      this.chrome.once('exit', abrir);
      this.chrome.kill();
    } else {
      abrir();
    }
  }

  encerrar() {
    clearInterval(this.timer);
    try { this.ws?.close(); } catch {}
    try { this.chrome?.kill(); } catch {}
  }

  // Hibernar: fecha o Chrome de um espaço escondido e sem sessões (as abas já estão salvas) para liberar
  // memória. A porta continua reservada; acordar() sobe o Chrome de novo e reabre as abas.
  hibernar() {
    if (this.hibernando) return;
    this.hibernando = true;
    this.encerrar();
    this.chrome = null;
    this.abas = new Map();
    this.alvo = null;
    this.mudarEstado('hibernando');
    if (TESTE) console.log('[teste] navegador hibernou:', this.espaco);
  }

  acordar() {
    this.vistoEm = Date.now();
    if (!this.hibernando) return;
    this.hibernando = false;
    this.abasRestauradas = false;
    this.quedas = [];
    this.mudarEstado('iniciando');
    this.iniciarChrome();
    this.timer = setInterval(() => this.atualizar(), 1000);
    if (TESTE) console.log('[teste] navegador acordou:', this.espaco);
  }

  cdp(metodo, params = {}) {
    if (this.ws?.readyState !== 1) return;
    // Clique ou tecla do usuário pelo bloco: a página só pode copiar para o Windows logo depois disso.
    if (metodo === 'Input.dispatchKeyEvent' || metodo === 'Input.insertText' || params.type === 'mousePressed') {
      this.ultimaEntrada = Date.now();
      // Clicou e a tela não muda há um tempo: traz a aba para frente e reinicia a transmissão (sem efeito
      // se só a página estava parada; ela manda um quadro novo e segue).
      if (params.type === 'mousePressed' && this.naTela && Date.now() - (this.ultimoQuadro || 0) > 4000) {
        this.ws.send(JSON.stringify({ id: ++this.seq, method: 'Page.bringToFront', params: {} }));
        this.ws.send(JSON.stringify({ id: ++this.seq, method: 'Page.stopScreencast', params: {} }));
        this.transmitir();
      }
    }
    this.ws.send(JSON.stringify({ id: ++this.seq, method: metodo, params }));
  }

  // Como cdp(), mas espera a resposta (null se a aba não responder em 3s).
  cdpPedir(metodo, params = {}) {
    return new Promise((ok) => {
      if (this.ws?.readyState !== 1) return ok(null);
      const id = ++this.seq;
      this.respostas.set(id, ok);
      this.ws.send(JSON.stringify({ id, method: metodo, params }));
      setTimeout(() => { if (this.respostas.delete(id)) ok(null); }, 3000);
    });
  }

  transmitir() {
    this.cdp('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: LARGURA_PAGINA, maxHeight: 2400, everyNthFrame: 1 });
  }

  pararTransmissao() { this.cdp('Page.stopScreencast'); }

  conectarAba(alvo) {
    if (this.alvo?.id === alvo.id && this.ws) return;
    try { this.ws?.close(); } catch {}
    this.alvo = alvo;
    this.quadro = null;
    const ws = new WebSocket(alvo.webSocketDebuggerUrl);
    this.ws = ws;
    ws.onopen = () => {
      this.cdp('Page.enable');
      // Copiar dentro da página (botão "copiar" do site, Ctrl+C repassado) vai para o Windows, não só para a
      // área de transferência do Chrome sem janela. Vale para a página atual e para as próximas desta aba.
      // A aba mostrada no bloco fica na frente: uma aba de fundo para de desenhar e parece travada
      // (acontece quando o MCP da Katarina traz outra aba para frente).
      this.cdp('Page.bringToFront');
      this.avisar('nav:dialogo', null);
      this.cdp('Runtime.enable'); // sem ele a função kcCopiar não volta nas páginas seguintes da aba
      this.cdp('Runtime.addBinding', { name: 'kcCopiar' });
      this.cdp('Page.addScriptToEvaluateOnNewDocument', { source: SCRIPT_COPIAR });
      this.cdp('Runtime.evaluate', { expression: SCRIPT_COPIAR });
      if (this.naTela) this.transmitir(); // espaço escondido (ou sem o bloco) não gasta CPU com quadros
      this.ajustarJanela();
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && this.respostas.has(m.id)) {
        this.respostas.get(m.id)(m.result || null);
        this.respostas.delete(m.id);
        return;
      }
      // alert/confirm/prompt/"sair da página?": no Chrome sem janela a caixa é invisível e trava a aba (cliques
      // e rolagem param) até ser respondida. O bloco mostra a caixa e responde por nav:dialogo.
      if (m.method === 'Page.javascriptDialogOpening') {
        this.avisar('nav:dialogo', { tipo: m.params.type, mensagem: String(m.params.message || '').slice(0, 500), padrao: m.params.defaultPrompt || '' });
        return;
      }
      if (m.method === 'Page.javascriptDialogClosed') {
        this.avisar('nav:dialogo', null);
        return;
      }
      if (m.method === 'Runtime.bindingCalled' && m.params.name === 'kcCopiar') {
        const texto = String(m.params.payload || '').slice(0, 1_000_000);
        // Como num navegador normal, copiar exige um gesto do usuário: senão um site trocaria a área de
        // transferência do Windows sozinho.
        if (!texto || !(Date.now() - (this.ultimaEntrada || 0) < 5000)) return;
        if (TESTE) console.log('[teste] copiado no navegador:', texto.slice(0, 80));
        clipboard.writeText(texto);
        return;
      }
      if (m.method === 'Page.screencastFrame') {
        const md = m.params.metadata;
        if (TESTE && (md.deviceWidth !== this.quadro?.deviceWidth || md.deviceHeight !== this.quadro?.deviceHeight)) {
          console.log('[teste] quadro do navegador', this.espaco, md.deviceWidth, 'x', md.deviceHeight);
        }
        const primeiro = !this.quadro;
        this.quadro = md;
        this.ultimoQuadro = Date.now();
        // Com o primeiro quadro dá para medir a folga da janela: reajusta já com ela.
        if (primeiro && !folga) setTimeout(() => this.ajustarJanela(), 300);
        this.avisar('nav:quadro', m.params.data);
        this.cdp('Page.screencastFrameAck', { sessionId: m.params.sessionId });
      }
    };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.alvo = null; } };
    this.avisar('nav:aba-atual', alvo.id);
  }

  // A janela do Chrome acompanha a proporção do bloco (largura fixa, altura proporcional): a página
  // preenche o bloco inteiro, sem faixas, e continua sendo desenhada como em tela de computador.
  ajustarJanela() {
    if (!this.alvo) return;
    const alvo = this.alvo.id;
    chamarBrowser(this.url, async (chamar) => {
      const janelaChrome = await chamar('Browser.getWindowForTarget', { targetId: alvo });
      if (!janelaChrome?.windowId) return;
      if (!folga && this.quadro) {
        folga = {
          w: Math.max(0, janelaChrome.bounds.width - Math.round(this.quadro.deviceWidth)),
          h: Math.max(0, janelaChrome.bounds.height - Math.round(this.quadro.deviceHeight)),
        };
      }
      const f = folga || { w: 0, h: 0 };
      await chamar('Browser.setWindowBounds', {
        windowId: janelaChrome.windowId,
        bounds: { width: LARGURA_PAGINA + f.w, height: this.alturaPagina + f.h },
      });
    });
  }

  // Logins do Geral para este Chrome (uma vez por abertura do Chrome).
  async copiarLogins() {
    this.loginsCopiados = true;
    const geral = navegadorDe('geral');
    // O do Geral pode estar hibernando (escondido e sem sessões): acorda para entregar os logins.
    geral.acordar();
    for (let i = 0; i < 20 && geral.estado !== 'ok'; i++) await new Promise((r) => setTimeout(r, 500));
    if (geral.estado !== 'ok') return;
    const doGeral = await chamarBrowser(geral.url, (chamar) => chamar('Storage.getCookies', {}));
    if (!doGeral?.cookies?.length) return;
    await chamarBrowser(this.url, (chamar) => chamar('Storage.setCookies', { cookies: doGeral.cookies }));
    if (TESTE) console.log('[teste] logins copiados para', this.espaco, doGeral.cookies.length);
  }

  gravarAbas(lista) {
    // O Chrome lista da aba mais nova para a mais antiga; salva da mais antiga para reabrir na mesma ordem.
    const urls = lista.map((a) => a.url).filter((u) => /^https?:\/\//.test(u)).reverse();
    const atual = this.alvo && /^https?:\/\//.test(this.abas.get(this.alvo.id)?.url || '') ? this.abas.get(this.alvo.id).url : urls[0];
    const json = JSON.stringify({ urls, atual });
    if (json === this.ultimaGravacao) return;
    this.ultimaGravacao = json;
    lerAbasSalvas()[this.espaco] = { urls, atual };
    gravarAbasSalvas();
  }

  // Reabre as abas salvas do espaço no lugar da aba em branco com que o Chrome abre.
  async restaurarAbas(lista) {
    this.abasRestauradas = true;
    const salvo = lerAbasSalvas()[this.espaco];
    if (!salvo?.urls?.length) return false;
    this.seguirDepoisDe = Date.now() + 8000;
    let ativa = null;
    let ultima = null;
    for (const url of salvo.urls) {
      try {
        // /json/new só aceita PUT nas versões novas do Chrome.
        const alvo = await (await fetch(`${this.url}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
        ultima = alvo;
        if (url === salvo.atual && !ativa) ativa = alvo;
      } catch {}
    }
    for (const a of lista.filter((x) => x.url === 'about:blank')) {
      try { await fetch(`${this.url}/json/close/${a.id}`); } catch {}
    }
    if (ativa || ultima) this.conectarAba(ativa || ultima);
    return true;
  }

  async atualizar() {
    if (this.emLogin || this.hibernando) return;
    if (this.naTela) this.vistoEm = Date.now();
    let lista;
    try {
      lista = (await (await fetch(`${this.url}/json/list`)).json()).filter((a) => a.type === 'page' && !a.url.startsWith('devtools://'));
    } catch {
      // Porta ainda fechada: o Chrome está subindo (o "perfil em uso" é detectado na saída dele).
      if (this.chrome) this.mudarEstado('iniciando');
      return;
    }
    this.mudarEstado('ok');
    if (!this.loginsCopiados) await this.copiarLogins();
    if (!this.abasRestauradas && (await this.restaurarAbas(lista))) return; // a próxima volta já vê as abas reabertas
    // Segue a ação: troca para a aba nova ou para a aba cujo endereço mudou.
    let seguir = null;
    for (const a of lista) {
      const antes = this.abas.get(a.id);
      if (this.abas.size && Date.now() > this.seguirDepoisDe && (!antes || antes.url !== a.url) && a.id !== this.alvo?.id) seguir = a;
    }
    const mudou = lista.length !== this.abas.size || lista.some((a) => {
      const antes = this.abas.get(a.id);
      return !antes || antes.url !== a.url || antes.title !== a.title;
    });
    this.abas = new Map(lista.map((a) => [a.id, a]));
    if (mudou) this.avisar('nav:abas', this.listaAbas());
    if (seguir) this.conectarAba(seguir);
    else if (lista.length && (!this.alvo || !this.abas.has(this.alvo.id))) this.conectarAba(lista[0]);
    if (Date.now() > this.seguirDepoisDe) this.gravarAbas(lista);
  }

  listaAbas() {
    return [...this.abas.values()].map((a) => ({ id: a.id, titulo: a.title || a.url, url: a.url }));
  }
}

// O navegador de um espaço, criado na primeira vez que alguém precisa dele (bloco ou terminal do espaço).
function navegadorDe(espaco) {
  const id = typeof espaco === 'string' && espaco ? espaco : 'geral';
  return navegadores.get(id) || new Navegador(id);
}

// Chrome de espaço escondido há mais de 5 minutos e sem nenhum terminal aberto: hiberna (KC_HIBERNAR_MS no teste).
const HIBERNAR_DEPOIS = Number(process.env.KC_HIBERNAR_MS) || 5 * 60 * 1000;
function hibernarOciosos() {
  for (const n of navegadores.values()) {
    if (n.hibernando || n.naTela || n.emLogin) continue;
    const temTerminal = [...terminais.values()].some((t) => t.espaco === n.espaco);
    if (!temTerminal && Date.now() - n.vistoEm > HIBERNAR_DEPOIS) n.hibernar();
  }
}

ipcMain.handle('nav:atual', (_e, espaco) => {
  const n = navegadorDe(espaco);
  return { estado: n.estado, abas: n.listaAbas(), atual: n.alvo?.id || null };
});
ipcMain.on('nav:login', (_e, espaco, url) => navegadorDe(espaco).abrirJanelaLogin(url || 'https://accounts.google.com'));
ipcMain.on('nav:tamanho', (_e, espaco, largura, altura) => {
  if (!(largura > 0 && altura > 0)) return;
  const n = navegadorDe(espaco);
  const nova = Math.max(400, Math.min(2400, Math.round((LARGURA_PAGINA * altura) / largura)));
  if (nova === n.alturaPagina) return;
  n.alturaPagina = nova;
  n.ajustarJanela();
});
ipcMain.on('nav:aba', (_e, espaco, id) => {
  const n = navegadorDe(espaco);
  const a = n.abas.get(id);
  if (a) n.conectarAba(a);
});
// Aba nova (botão + do bloco ou app de site): abre e já passa a mostrar ela.
async function abrirAba(espaco, url = 'about:blank') {
  const n = navegadorDe(espaco);
  try {
    const alvo = await (await fetch(`${n.url}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
    n.conectarAba(alvo);
  } catch {}
}
ipcMain.on('nav:nova-aba', (_e, espaco, url) => abrirAba(espaco, url));
ipcMain.on('nav:responder-dialogo', (_e, espaco, aceitar, texto) => {
  navegadorDe(espaco).cdp('Page.handleJavaScriptDialog', { accept: Boolean(aceitar), ...(typeof texto === 'string' ? { promptText: texto } : {}) });
});
// Fechar a última aba deixaria o Chrome sem página para transmitir: antes abre uma em branco.
ipcMain.on('nav:fechar-aba', async (_e, espaco, id) => {
  const n = navegadorDe(espaco);
  if (!n.abas.has(id)) return;
  if (n.abas.size === 1) await abrirAba(espaco);
  else if (n.alvo?.id === id) {
    const vizinha = [...n.abas.values()].find((a) => a.id !== id);
    if (vizinha) n.conectarAba(vizinha);
  }
  try { await fetch(`${n.url}/json/close/${id}`); } catch {}
});
// Bloco do navegador tirado do canvas: para de transmitir a tela e, sem sessões no espaço, o Chrome pode
// hibernar mesmo com o espaço na tela. A Katarina continua podendo usar (o terminal acorda o Chrome).
const espacosSemBloco = new Set();
ipcMain.on('nav:bloco', (_e, espaco, aberto) => {
  if (aberto) espacosSemBloco.delete(espaco);
  else espacosSemBloco.add(espaco);
  const n = navegadores.get(espaco);
  if (!n) return;
  if (!aberto) n.pararTransmissao();
  else if (n.visivel) { n.acordar(); n.transmitir(); }
});
ipcMain.on('nav:ir', (_e, espaco, url) => {
  const destino = /^[a-z]+:\/\//i.test(url) || url.startsWith('about:') ? url
    : /^[^\s]+\.[^\s]+$/.test(url) ? `https://${url}` : `https://www.google.com/search?q=${encodeURIComponent(url)}`;
  navegadorDe(espaco).cdp('Page.navigate', { url: destino });
});
ipcMain.on('nav:voltar', (_e, espaco) => navegadorDe(espaco).cdp('Runtime.evaluate', { expression: 'history.back()' }));
ipcMain.on('nav:recarregar', (_e, espaco) => navegadorDe(espaco).cdp('Page.reload'));

// Coordenadas chegam como fração (0..1) da imagem; o CDP quer pixels da página.
const pixel = (n, fx, fy) => ({ x: fx * (n.quadro?.deviceWidth || 1366), y: fy * (n.quadro?.deviceHeight || 768) });
// "botoes" é o ev.buttons do DOM (1 esquerdo, 2 direito, 4 meio), a mesma máscara do CDP. Movimento com botão
// apertado vai com ele: senão a página vê o mouse solto e não arrasta (nós do n8n, por exemplo).
ipcMain.on('nav:mouse', (_e, espaco, { tipo, fx, fy, botao, cliques, botoes }) => {
  const n = navegadorDe(espaco);
  const b = Number(botoes) || 0;
  const button = tipo === 'mouseMoved' ? (b & 1 ? 'left' : b & 2 ? 'right' : b & 4 ? 'middle' : 'none') : botao || 'none';
  n.cdp('Input.dispatchMouseEvent', { type: tipo, ...pixel(n, fx, fy), button, buttons: b, clickCount: cliques || 0 });
});
ipcMain.on('nav:roda', (_e, espaco, { fx, fy, dx, dy }) => {
  const n = navegadorDe(espaco);
  n.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', ...pixel(n, fx, fy), deltaX: dx, deltaY: dy });
});
ipcMain.on('nav:texto', (_e, espaco, texto) => navegadorDe(espaco).cdp('Input.insertText', { text: texto }));
ipcMain.on('nav:tecla', (_e, espaco, { key, code, keyCode, modificadores }) => {
  const n = navegadorDe(espaco);
  const base = { key, code, windowsVirtualKeyCode: keyCode, modifiers: modificadores };
  n.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) });
  if (key === 'Enter') n.cdp('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
  n.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
});

// Ctrl+C no bloco do navegador: o texto selecionado na página (ou no campo em foco, menos senha).
ipcMain.handle('nav:copiar', async (_e, espaco) => {
  const r = await navegadorDe(espaco).cdpPedir('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const a = document.activeElement;
      const campo = a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'password'));
      if (campo && a.selectionStart !== a.selectionEnd) return a.value.slice(a.selectionStart, a.selectionEnd);
      return String(getSelection());
    })()`,
  });
  return r?.result?.value || '';
});

// Ctrl+A / Ctrl+X / Ctrl+Z / Ctrl+Y: a tecla com o comando de edição correspondente do Chrome.
ipcMain.on('nav:atalho', (_e, espaco, { key, code, keyCode, modificadores, comando }) => {
  const n = navegadorDe(espaco);
  const base = { key, code, windowsVirtualKeyCode: keyCode, modifiers: modificadores };
  n.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, commands: [comando] });
  n.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
});

// ---------- Espaços de trabalho (um por projeto) ----------
// Layout de cada espaço (blocos, ligações, visão) e o espaço ativo, num arquivo do app (fora do vault).

const arquivoEspacos = () => path.join(app.getPath('userData'), 'espacos.json');
let espacos = null;
let esperaGravarEspacos = null;

function lerEspacos() {
  if (!espacos) {
    try { espacos = JSON.parse(fs.readFileSync(arquivoEspacos(), 'utf8')); } catch { espacos = null; }
    if (!espacos?.espacos) espacos = { ativo: 'geral', espacos: {} };
  }
  return espacos;
}

const espacoAtivo = () => lerEspacos().ativo || 'geral';

function gravarEspacosJa() {
  clearTimeout(esperaGravarEspacos);
  esperaGravarEspacos = null;
  try { fs.writeFileSync(arquivoEspacos(), JSON.stringify(espacos)); } catch {}
}

ipcMain.handle('espacos:ler', () => lerEspacos());
ipcMain.on('espacos:gravar', (_e, id, dados) => {
  const e = lerEspacos();
  e.espacos[id] = { ...e.espacos[id], ...dados };
  clearTimeout(esperaGravarEspacos);
  esperaGravarEspacos = setTimeout(gravarEspacosJa, 400);
});
ipcMain.on('espaco:ativar', (_e, id) => {
  const e = lerEspacos();
  if (e.ativo === id) return;
  const anterior = espacoAtivo();
  e.ativo = id;
  gravarEspacosJa();
  // Cada espaço tem o seu Chrome: nada de trocar abas, só transmitir a tela do espaço que ficou visível.
  navegadores.get(anterior)?.pararTransmissao();
  if (espacosSemBloco.has(id)) return; // sem o bloco na tela: o Chrome fica como está (a sessão acorda se precisar)
  const n = navegadorDe(id);
  n.acordar();
  n.transmitir();
});

// Fechar um projeto (× na barra lateral): os terminais dele já foram fechados pela tela; aqui sai o Chrome.
// O layout continua salvo: reabrir o projeto retoma as conversas e as abas.
ipcMain.on('espaco:fechar', (_e, id) => {
  const n = navegadores.get(id);
  if (!n || id === 'geral') return;
  n.encerrar();
  navegadores.delete(id);
  if (TESTE) console.log('[teste] espaço fechado:', id);
});

// ---------- Vault: projetos, tarefas e notas ----------
// Usa as mesmas bibliotecas da Katarina (lib/vault.mjs e lib/tarefas.mjs): a regra é uma só.

let libs = null;
async function katarina() {
  if (!libs) {
    libs = {
      vault: await import(pathToFileURL(path.join(KATARINA_DIR, 'lib', 'vault.mjs')).href),
      tarefas: await import(pathToFileURL(path.join(KATARINA_DIR, 'lib', 'tarefas.mjs')).href),
      telegram: await import(pathToFileURL(path.join(KATARINA_DIR, 'lib', 'telegram.mjs')).href),
      ia: await import(pathToFileURL(path.join(KATARINA_DIR, 'lib', 'ia.mjs')).href),
    };
  }
  return libs;
}

const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

// Última vez que uma sessão do Claude Code rodou na pasta (contando worktrees dela).
// O Claude Code guarda as conversas em ~/.claude/projects/<pasta com tudo que não é letra/número trocado por ->.
function ultimaSessaoNaPasta(pasta) {
  const codigo = path.resolve(pasta).replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  let maior = 0;
  let dirs = [];
  try { dirs = fs.readdirSync(PROJETOS_DIR); } catch { return null; }
  for (const d of dirs) {
    const dl = d.toLowerCase();
    if (dl !== codigo && !dl.startsWith(`${codigo}--claude-worktrees-`)) continue;
    let arquivos = [];
    try { arquivos = fs.readdirSync(path.join(PROJETOS_DIR, d)); } catch { continue; }
    for (const f of arquivos) {
      if (!f.endsWith('.jsonl')) continue;
      try { maior = Math.max(maior, fs.statSync(path.join(PROJETOS_DIR, d, f)).mtimeMs); } catch {}
    }
  }
  return maior || null;
}

// Um item por projeto. O projeto de uma nota é o "projeto:" do frontmatter, a linha "Projeto: [[nota]]" do texto (uma
// série ou plano dentro de um projeto não vira outro projeto) ou o começo do nome antes de " - "
// ("GarimpaTech - regras…" é do GarimpaTech). A nota principal é a de nome igual ao do projeto: dela vêm
// "pasta:" (código do projeto) e "tag:" (das tarefas; padrão: o nome sem espaços nem acentos).
ipcMain.handle('projetos:listar', () => listarProjetos());
async function listarProjetos() {
  const { vault } = await katarina();
  const ocultos = lerOcultos();
  const porProjeto = new Map();
  for (const abs of vault.listarNotas('Projetos')) {
    const caminho = vault.relativo(abs);
    const texto = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    const nome = path.basename(caminho, '.md');
    const ligado = texto.match(/^Projeto: \[\[(?:[^\]|#]*\/)?([^\]|#/]+)/m)?.[1];
    const projeto = String(vault.propriedade(texto, 'projeto') || (ligado || nome).split(' - ')[0]).trim();
    if (!porProjeto.has(projeto)) porProjeto.set(projeto, []);
    porProjeto.get(projeto).push({ caminho, nome, texto, editada: fs.statSync(abs).mtimeMs });
  }
  const lista = [...porProjeto].map(([projeto, notas]) => {
    const principal = notas.find((n) => n.nome === projeto);
    const prop = (nome) => (principal && vault.propriedade(principal.texto, nome)) || notas.map((n) => vault.propriedade(n.texto, nome)).find(Boolean);
    const pasta = prop('pasta') || null;
    const tag = String(prop('tag') || semAcento(projeto).toLowerCase().replace(/[^a-z0-9]/g, '')).replace(/^#/, '');
    const servico = prop('servico') || null;
    if (servico) {
      // A nota de onde saem os {campos} do serviço (a principal, ou a que tem "servico:").
      const nota = principal && vault.propriedade(principal.texto, 'servico') ? principal : notas.find((n) => vault.propriedade(n.texto, 'servico'));
      servicoDoEspaco.set(`p:${projeto}`, { nome: String(servico), nota: nota.caminho });
    } else {
      servicoDoEspaco.delete(`p:${projeto}`);
    }
    return {
      id: `p:${projeto}`, nome: projeto, pasta, tag, servico, pastaExiste: pasta ? fs.existsSync(pasta) : null,
      nota: (principal || notas[0]).caminho,
      notas: notas.map((n) => n.caminho),
      ultimaSessao: pasta ? ultimaSessaoNaPasta(pasta) : null,
      estado: prop('estado') || null,
      oculto: ocultos.includes(projeto),
      editada: Math.max(...notas.map((n) => n.editada)),
    };
  });
  // Projeto com sessão mais recente em cima; os sem pasta (ou sem sessão) depois, pela última edição.
  lista.sort((a, b) => (b.ultimaSessao || 0) - (a.ultimaSessao || 0) || b.editada - a.editada);
  return lista;
}

// Projetos removidos do canvas: só saem da lista; as notas ficam no vault (o canvas nunca apaga nota).
const arquivoOcultos = () => path.join(app.getPath('userData'), 'projetos-ocultos.json');
function lerOcultos() {
  try { return JSON.parse(fs.readFileSync(arquivoOcultos(), 'utf8')); } catch { return []; }
}
function gravarOcultos(lista) {
  fs.writeFileSync(arquivoOcultos(), JSON.stringify([...new Set(lista)], null, 2));
}
ipcMain.handle('projeto:ocultar', (_e, nome) => { gravarOcultos([...lerOcultos(), String(nome)]); return { ok: true }; });
ipcMain.handle('projeto:mostrar', (_e, nome) => { gravarOcultos(lerOcultos().filter((n) => n !== nome)); return { ok: true }; });

ipcMain.handle('projeto:escolher-pasta', async () => {
  const r = await dialog.showOpenDialog(janela, { title: 'Pasta do código do projeto', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// Projeto novo pelo canvas: cria a nota principal em Projetos/, no mesmo formato das que já existem.
// Nunca sobrescreve: nome de projeto (ou nota) que já existe volta como erro.
ipcMain.handle('projeto:criar', async (_e, dados) => {
  const { vault } = await katarina();
  if (!String(dados?.nome || '').trim()) return { erro: 'Dê um nome ao projeto.' };
  // " - " separa o projeto do resto do nome da nota ("GarimpaTech - regras…"): no nome do projeto vira travessão.
  const nome = vault.nomeSeguro(String(dados.nome)).replace(/ - /g, ' – ');
  const existente = (await listarProjetos()).find((p) => p.nome.toLowerCase() === nome.toLowerCase());
  if (existente) return { erro: existente.oculto ? `"${existente.nome}" já existe e foi removido do canvas: restaure em "Removidos".` : `Já existe um projeto "${existente.nome}".` };
  const pasta = String(dados.pasta || '').trim();
  if (pasta && !(fs.existsSync(pasta) && fs.statSync(pasta).isDirectory())) return { erro: `Pasta não encontrada: ${pasta}` };
  const tag = String(dados.tag || '').replace(/^#/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '') || semAcento(nome).toLowerCase().replace(/[^a-z0-9]/g, '');
  const frontmatter = ['---', 'tipo: projeto', `projeto: ${nome}`, ...(pasta ? [`pasta: ${path.resolve(pasta)}`] : []), `tag: ${tag}`, '---'];
  const corpo = `${frontmatter.join('\n')}\n# ${nome}\n\nNota principal do projeto, criada pelo [[Katarina Canvas]]. Tarefas com \`#${tag}\` aparecem no espaço dele.\n`;
  try {
    vault.escreverNota(`Projetos/${nome}`, corpo, 'criar');
  } catch (e) {
    return { erro: e.message };
  }
  gravarOcultos(lerOcultos().filter((n) => n !== nome));
  return { ok: true, id: `p:${nome}` };
});

ipcMain.handle('tarefas:listar', async () => {
  const { tarefas } = await katarina();
  return tarefas.agrupar(tarefas.abertas());
});

ipcMain.handle('tarefas:concluir', async (_e, caminho, numero, texto) => {
  const { tarefas } = await katarina();
  try {
    tarefas.concluirLinha(caminho, numero, texto);
    return { ok: true };
  } catch (e) {
    return { erro: e.message };
  }
});

// ---------- Histórico do projeto ----------
// As conversas que a Katarina registra em Sessões/ (uma nota por sessão, com o resumo do Haiku), mais recentes primeiro.
// Uma sessão é do projeto quando cita a pasta do código, uma nota do projeto ou o nome dele no título/resumo. A pasta
// onde ela rodou só decide quando ela não cita projeto nenhum (quase tudo roda na pasta da Katarina).
const normalizado = (s) => semAcento(String(s || '')).toLowerCase().replace(/\\/g, '/');
const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function projetosCitados(s, projetos) {
  const corpo = normalizado(s.texto);
  const cabeca = normalizado(`${s.titulo} ${s.resumo || ''}`);
  const porNome = projetos.filter((p) => new RegExp(`(^|[^a-z0-9])${escaparRegex(normalizado(p.nome))}($|[^a-z0-9])`).test(cabeca));
  // "Katarina Canvas" no título não é também do projeto "Katarina".
  const nomes = porNome.filter((p) => !porNome.some((o) => o !== p && normalizado(o.nome).includes(normalizado(p.nome))));
  return projetos.filter((p) => nomes.includes(p)
    || (p.pasta && corpo.includes(`${normalizado(path.resolve(p.pasta))}/`))
    || p.notas.some((n) => corpo.includes(normalizado(n))));
}

function pastaDoProjeto(diretorio, projetos) {
  if (!diretorio) return null;
  const d = `${normalizado(diretorio)}/`;
  return projetos.filter((p) => p.pasta && d.startsWith(`${normalizado(path.resolve(p.pasta))}/`))
    .sort((a, b) => b.pasta.length - a.pasta.length)[0] || null;
}

ipcMain.handle('historico:listar', async (_e, espaco) => {
  const { vault } = await katarina();
  const projetos = await listarProjetos();
  const sessoes = [];
  for (const abs of vault.listarNotas('Sessões')) {
    let texto;
    try { texto = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'); } catch { continue; }
    if (vault.propriedade(texto, 'tipo') !== 'sessao') continue;
    const caminho = vault.relativo(abs);
    const resumo = vault.propriedade(texto, 'resumo');
    const s = {
      caminho,
      titulo: (texto.match(/^# (.+)$/m)?.[1] || path.basename(caminho, '.md').replace(/^\d{4}-\d{2}-\d{2} \d{4} - /, '')).trim(),
      resumo: resumo && resumo !== 'pendente' ? String(resumo) : null,
      data: String(vault.propriedade(texto, 'data') || ''),
      inicio: String(vault.propriedade(texto, 'inicio') || ''),
      sessionId: vault.propriedade(texto, 'sessao') || null,
      diretorio: vault.propriedade(texto, 'diretorio') || null,
      texto,
    };
    if (espaco !== 'geral') {
      const citados = projetosCitados(s, projetos);
      const donos = citados.length ? citados : [pastaDoProjeto(s.diretorio, projetos)].filter(Boolean);
      if (!donos.some((p) => p.id === espaco)) continue;
    }
    delete s.texto;
    sessoes.push(s);
  }
  sessoes.sort((a, b) => `${b.data} ${b.inicio}`.localeCompare(`${a.data} ${a.inicio}`));
  return sessoes.slice(0, 40);
});

// ---------- Custo e tokens ----------
// custo.mjs lê as transcrições de todas as pastas num processo à parte (são centenas de MB) e devolve o total por dia
// e por pasta. Aqui cada pasta vira o projeto dono dela (a pasta mais específica), ou fica com o próprio nome.
// Pasta sem projeto: as do vault, as temporárias e a do usuário viram um grupo só, com nome legível.
function nomeDaPasta(pasta) {
  if (!pasta) return '(sem pasta)';
  const p = `${normalizado(pasta)}/`;
  if (VAULT && p.startsWith(`${normalizado(VAULT)}/`)) return 'Vault do Obsidian';
  if (/\/appdata\/(local\/temp|local\/claude|roaming\/claude)\//.test(p)) return 'Pastas temporárias';
  if (p === `${normalizado(os.homedir())}/`) return 'Pasta do usuário';
  return path.basename(pasta);
}

let custoEmAndamento = null;
ipcMain.handle('custo:resumo', () => {
  custoEmAndamento ||= new Promise((ok) => {
    execFile(process.env.KC_NODE || 'node', ['--no-warnings', path.join(__dirname, 'custo.mjs'), path.join(app.getPath('userData'), 'custo-cache.json')],
      { windowsHide: true, timeout: 300000, maxBuffer: 32 * 1024 * 1024 },
      async (erro, saida) => {
        try {
          const r = JSON.parse(saida);
          const projetos = await listarProjetos();
          const linhas = r.linhas.map((l) => {
            const p = pastaDoProjeto(l.pasta, projetos);
            return { ...l, projeto: p ? p.nome : nomeDaPasta(l.pasta), idProjeto: p?.id || null };
          });
          ok({ linhas, semPreco: r.semPreco });
        } catch (e) {
          ok({ erro: erro?.message || e.message });
        }
      });
  }).finally(() => { custoEmAndamento = null; });
  return custoEmAndamento;
});

// Texto da nota e a hora da última alteração (para o bloco saber se a nota mudou enquanto ela era editada).
ipcMain.handle('nota:ler', async (_e, caminho) => {
  const { vault } = await katarina();
  try {
    const abs = vault.caminhoNota(caminho);
    return { texto: fs.readFileSync(abs, 'utf8'), mtime: fs.statSync(abs).mtimeMs };
  } catch { return null; }
});

// Grava o que o usuário editou no bloco. Se a nota mudou no disco depois que ele começou a editar (Obsidian,
// Katarina), não sobrescreve: devolve conflito e o bloco mostra a versão nova.
ipcMain.handle('nota:gravar', async (_e, caminho, texto, mtimeLido) => {
  const { vault } = await katarina();
  try {
    const abs = vault.caminhoNota(caminho);
    if (Math.abs(fs.statSync(abs).mtimeMs - mtimeLido) > 1) return { conflito: true };
    fs.writeFileSync(abs, texto);
    return { ok: true, mtime: fs.statSync(abs).mtimeMs };
  } catch (e) {
    return { erro: e.message };
  }
});

// Nota nova no Inbox do vault (botão "+ Nota"). Não sobrescreve: nome repetido ganha um número.
ipcMain.handle('nota:criar', async (_e, titulo) => {
  const { vault } = await katarina();
  const base = vault.nomeSeguro(titulo || 'Nota nova');
  let rel = `Inbox/${base}`;
  for (let i = 2; vault.existeNota(rel); i++) rel = `Inbox/${base} ${i}`;
  return vault.escreverNota(rel, `# ${base}\n\n`, 'criar');
});

// Caixa "Fale com a Katarina": sugestão de projeto quando o texto não diz (ver destino.js).
const ia = { perguntar: async (p) => {
  if (process.env.KC_TESTE_SEM_CLAUDE) throw new Error('sem IA no teste');
  return (await katarina()).ia.perguntar(p);
} };
ipcMain.handle('destino:sugerir', async (_e, texto) => {
  let timer;
  try {
    const projetos = [{ id: 'geral', nome: 'Geral', estado: 'assuntos que não são de nenhum projeto da lista' }, ...(await listarProjetos()).filter((p) => !p.oculto)];
    const limite = new Promise((_ok, erro) => { timer = setTimeout(() => erro(new Error('demorou demais')), 25000); });
    return await Promise.race([destino.sugerir(texto, projetos, (p) => ia.perguntar(p)), limite]);
  } catch (e) {
    console.log('[destino]', e.message);
    return { erro: e.message };
  } finally { clearTimeout(timer); }
});

// Busca do Ctrl+K: notas do vault e conversas antigas, num processo à parte (ver buscar.mjs).
ipcMain.handle('busca:buscar', (_e, consulta) => new Promise((ok) => {
  if (!String(consulta || '').trim()) return ok({ notas: [], sessoes: [] });
  execFile(process.env.KC_NODE || 'node', ['--no-warnings', path.join(__dirname, 'buscar.mjs'), String(consulta)],
    { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 },
    (erro, saida) => { try { ok(JSON.parse(saida)); } catch { ok({ notas: [], sessoes: [], erro: erro?.message || 'busca falhou' }); } });
}));

// Arquivo mexido por uma sessão: abre no VS Code (ou no programa padrão, se não houver VS Code).
// Chama o Code.exe direto, sem shell: o nome do arquivo vem das transcrições e não pode virar comando.
const VSCODE = [
  path.join(os.homedir(), 'AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe'),
  'C:\\Program Files\\Microsoft VS Code\\Code.exe',
].find((p) => fs.existsSync(p));
ipcMain.on('arquivo:abrir', (_e, caminho) => {
  if (!caminho || !fs.existsSync(caminho)) return;
  if (TESTE) { console.log('[teste] abriria arquivo:', caminho); return; }
  if (VSCODE) execFile(VSCODE, ['-g', caminho], { windowsHide: true }, (erro) => { if (erro) shell.openPath(caminho); });
  else shell.openPath(caminho);
});

// ---------- Apps (botão "Apps" da barra) ----------
// A lista fica em apps.json (pasta de dados do app) e pode crescer à mão ou pedindo à Katarina. Tipos:
// navegador | sessao (Katarina) | terminal (comando, pasta) | nota | git | site (url) | programa (caminho, args).
const arquivoApps = () => path.join(app.getPath('userData'), 'apps.json');
const APPS_PADRAO = [
  { nome: 'Navegador', icone: '🌐', tipo: 'navegador' },
  { nome: 'Katarina', icone: '✦', tipo: 'sessao' },
  { nome: 'PowerShell', icone: '❯', tipo: 'terminal', comando: '' },
  { nome: 'CMD', icone: '▣', tipo: 'terminal', comando: 'cmd.exe' },
  { nome: 'Nota', icone: '📝', tipo: 'nota' },
  { nome: 'Git', icone: '⎇', tipo: 'git' },
];

function lerApps() {
  try {
    const lista = JSON.parse(fs.readFileSync(arquivoApps(), 'utf8'));
    if (Array.isArray(lista)) return lista.filter((a) => a && a.nome && a.tipo);
  } catch (e) {
    if (e.code !== 'ENOENT') return [...APPS_PADRAO, { nome: 'apps.json com erro', icone: '⚠', tipo: 'editar' }];
  }
  try { fs.writeFileSync(arquivoApps(), JSON.stringify(APPS_PADRAO, null, 2)); } catch {}
  return APPS_PADRAO;
}

ipcMain.handle('apps:ler', () => lerApps());
ipcMain.on('apps:editar', () => {
  lerApps(); // garante que o arquivo existe
  if (TESTE) { console.log('[teste] abriria apps.json'); return; }
  if (VSCODE) execFile(VSCODE, [arquivoApps()], { windowsHide: true }, (erro) => { if (erro) shell.openPath(arquivoApps()); });
  else shell.openPath(arquivoApps());
});
// Programa externo: só os que estão no apps.json (a tela manda o índice, não o caminho).
ipcMain.on('apps:programa', (_e, indice) => {
  const a = lerApps()[indice];
  if (a?.tipo !== 'programa' || !a.caminho) return;
  if (TESTE) { console.log('[teste] abriria programa:', a.caminho); return; }
  if (!a.args?.length) { shell.openPath(a.caminho); return; }
  try { require('child_process').spawn(a.caminho, a.args, { detached: true, stdio: 'ignore', cwd: a.pasta || os.homedir() }).unref(); } catch {}
});

ipcMain.on('nota:obsidian', (_e, caminho) => {
  if (!VAULT) return;
  shell.openExternal(`obsidian://open?vault=${encodeURIComponent(path.basename(VAULT))}&file=${encodeURIComponent(caminho.replace(/\.md$/, ''))}`);
});

// ---------- Git do projeto (bloco Git) ----------

function git(pasta, args) {
  return new Promise((ok) => execFile('git', args, { cwd: pasta, windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 15000 },
    (erro, saida) => ok(erro ? null : saida)));
}

// Branch, quanto está à frente/atrás do remoto, arquivos alterados e últimos commits.
ipcMain.handle('git:estado', async (_e, pasta) => {
  if (!pasta || !fs.existsSync(pasta)) return { repo: false, erro: 'pasta não encontrada' };
  const status = await git(pasta, ['status', '--porcelain=v1', '-b', '-uall']);
  if (status == null) return { repo: false };
  const [cabeca, ...linhas] = status.split('\n').filter(Boolean);
  // "## branch...origin/branch [ahead 1, behind 2]" (o nome da branch pode ter pontos, ex.: v1.2-fix)
  const m = cabeca.match(/^## (?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/);
  const contagem = m?.[3] || '';
  const arquivos = linhas.map((l) => ({ codigo: l.slice(0, 2), caminho: l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop() }));
  const log = await git(pasta, ['log', '-6', '--pretty=format:%h%x09%s%x09%cr']);
  const commits = (log || '').split('\n').filter(Boolean).map((l) => {
    const [hash, assunto, quando] = l.split('\t');
    return { hash, assunto, quando };
  });
  return {
    repo: true, branch: m?.[1] || '?', arquivos, commits,
    frente: Number(contagem.match(/ahead (\d+)/)?.[1] || 0),
    atras: Number(contagem.match(/behind (\d+)/)?.[1] || 0),
  };
});

// Diff de um arquivo (o que mudou desde o último commit). Arquivo novo (não rastreado): o conteúdo todo.
ipcMain.handle('git:diff', async (_e, pasta, arquivo, codigo) => {
  if (!pasta || !arquivo || arquivo.startsWith('-')) return '';
  if (codigo === '??') {
    try {
      const abs = path.resolve(pasta, arquivo);
      if (!abs.startsWith(path.resolve(pasta))) return '';
      const texto = fs.readFileSync(abs, 'utf8').split('\n').slice(0, 400);
      return [`+++ ${arquivo} (novo)`, ...texto.map((l) => `+${l}`)].join('\n');
    } catch { return '(não deu para ler o arquivo)'; }
  }
  const diff = await git(pasta, ['diff', 'HEAD', '--', arquivo]) ?? await git(pasta, ['diff', '--cached', '--', arquivo]);
  return (diff || '(sem diferenças)').slice(0, 200000);
});

// ---------- Serviço do projeto (botão ▶ Iniciar na barra do espaço) ----------
// A nota do projeto com "servico: <nome>" no frontmatter ganha o botão. O que o nome quer dizer fica em
// servicos.json (pasta de dados do app): container do Docker, endereço de saúde e a página que abre no navegador
// do espaço. Valores com {campo} vêm do frontmatter da nota (ex.: WEBHOOK_URL: "{webhook_url}"); campo vazio tira a variável.
// O docker roda por execFile, sem shell. Parar é só "docker stop": o canvas nunca remove container nem volume.
const arquivoServicos = () => path.join(app.getPath('userData'), 'servicos.json');
const SERVICOS_PADRAO = {
  n8n: {
    container: 'n8n',
    imagem: 'n8nio/n8n',
    portas: ['5678:5678'],
    volumes: ['n8n_data:/home/node/.n8n'],
    env: { WEBHOOK_URL: '{webhook_url}' },
    saude: 'http://localhost:5678/healthz/readiness', // o /healthz diz ok antes de as rotas e o editor carregarem
    abrir: 'http://localhost:5678',
    // Processos que sobem depois do container e param antes dele. "ativo": endereço que responde com o texto
    // "contem" quando o processo está no ar (a API local do ngrok lista os túneis). Já no ar (aberto fora do
    // canvas): não sobe outro e o Parar não fecha esse.
    auxiliares: [{
      nome: 'ngrok',
      comando: 'ngrok',
      args: ['http', '--url={ngrok_dominio}', '5678', '--log', 'stdout'],
      ativo: { url: 'http://127.0.0.1:4040/api/tunnels', contem: '{ngrok_dominio}' },
    }],
  },
};
const arquivoProcessos = () => path.join(app.getPath('userData'), 'servicos-processos.json'); // "<espaço>|<auxiliar>" -> pid
const servicoDoEspaco = new Map(); // espaço -> { nome, nota } (preenchido pela lista de projetos)
const servicoOcupado = new Map(); // espaço -> 'subindo' | 'parando'
const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms));

function lerServicos() {
  try {
    const s = JSON.parse(fs.readFileSync(arquivoServicos(), 'utf8'));
    if (s && typeof s === 'object' && !Array.isArray(s)) return s;
  } catch (e) {
    if (e.code !== 'ENOENT') return {};
  }
  try { fs.writeFileSync(arquivoServicos(), JSON.stringify(SERVICOS_PADRAO, null, 2)); } catch {}
  return SERVICOS_PADRAO;
}

function docker(args, timeout = 30000) {
  return new Promise((ok) => execFile('docker', args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 },
    (erro, saida, saidaErro) => ok({ ok: !erro, saida: String(saida || '').trim(), erro: String(saidaErro || erro?.message || '').trim() })));
}

// Responde 200 (e, se for JSON com "status", status "ok", como o /healthz do n8n).
async function saudavel(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return j?.status === undefined || j.status === 'ok';
  } catch { return false; }
}

// Configuração do serviço do espaço com os {campos} trocados. null: o espaço não tem serviço.
async function configServico(espaco) {
  if (!servicoDoEspaco.has(espaco)) await listarProjetos().catch(() => {});
  const s = servicoDoEspaco.get(espaco);
  if (!s) return null;
  const cfg = lerServicos()[s.nome];
  if (!cfg) return { erro: `"${s.nome}" não está em servicos.json` };
  const textos = [cfg.container, cfg.imagem, ...(cfg.portas || []), ...(cfg.volumes || [])];
  // Nada que o docker leia como opção (começando com "-") e nome de container válido.
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(cfg.container || '') || textos.some((t) => typeof t !== 'string' || t.startsWith('-'))) {
    return { erro: `configuração inválida de "${s.nome}" em servicos.json` };
  }
  // O teste nunca mexe nos containers de verdade (o n8n de uso real, por exemplo).
  if (TESTE && !cfg.container.startsWith('kc-teste')) return { erro: 'no modo de teste só containers kc-teste*' };
  const { vault } = await katarina();
  let texto = '';
  try { texto = fs.readFileSync(vault.caminhoNota(s.nota), 'utf8').replace(/\r\n/g, '\n'); } catch {}
  // null quando algum {campo} não está na nota.
  const trocar = (v) => {
    let faltou = false;
    const valor = String(v).replace(/\{([\w-]+)\}/g, (_m, campo) => {
      const p = vault.propriedade(texto, campo);
      if (!p) faltou = true;
      return p || '';
    });
    return faltou ? null : valor;
  };
  const env = Object.entries(cfg.env || {}).map(([k, v]) => (trocar(v) === null ? null : `${k}=${trocar(v)}`)).filter(Boolean);
  // Auxiliar com {campo} faltando fica de fora. No teste só roda node (nunca o ngrok de verdade).
  const auxiliares = [];
  for (const a of Array.isArray(cfg.auxiliares) ? cfg.auxiliares : []) {
    if (typeof a?.nome !== 'string' || typeof a.comando !== 'string' || !Array.isArray(a.args) || !a.args.every((x) => typeof x === 'string')) continue;
    if (TESTE && a.comando !== 'node') continue;
    const args = a.args.map(trocar);
    const ativo = a.ativo && { url: trocar(a.ativo.url), contem: trocar(a.ativo.contem || '') };
    if (args.includes(null) || (ativo && (ativo.url === null || ativo.contem === null))) continue;
    auxiliares.push({ nome: a.nome, comando: a.comando, args, ativo, chave: `${espaco}|${a.nome}` });
  }
  return { ...cfg, nome: s.nome, env, auxiliares };
}

// ---------- Auxiliares do serviço (ex.: túnel do ngrok) ----------

function lerProcessos() {
  try { return JSON.parse(fs.readFileSync(arquivoProcessos(), 'utf8')) || {}; } catch { return {}; }
}
function gravarProcesso(chave, pid) {
  const p = lerProcessos();
  if (pid) p[chave] = pid; else delete p[chave];
  try { fs.writeFileSync(arquivoProcessos(), JSON.stringify(p)); } catch {}
}

// Nome do executável de um pid ("ngrok.exe"), ou null se o processo não existe mais.
function imagemDoPid(pid) {
  return new Promise((ok) => execFile('tasklist', ['/FI', `PID eq ${Number(pid)}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10000 },
    (erro, saida) => ok(erro ? null : (String(saida).match(/^"([^"]+)"/m)?.[1] || null))));
}

// O pid anotado ainda é o processo que o canvas abriu (e não outro que herdou o número)?
async function pidDoAuxiliar(a) {
  const pid = lerProcessos()[a.chave];
  if (!pid) return null;
  const imagem = (await imagemDoPid(pid))?.toLowerCase();
  return imagem && imagem.startsWith(path.basename(a.comando).toLowerCase().replace(/\.exe$/, '')) ? pid : null;
}

async function auxiliarAtivo(a) {
  if (!a.ativo) return Boolean(await pidDoAuxiliar(a));
  try {
    const r = await fetch(a.ativo.url, { signal: AbortSignal.timeout(2000) });
    return r.ok && (await r.text()).includes(a.ativo.contem);
  } catch { return false; }
}

async function estadoAuxiliares(cfg) {
  return Promise.all(cfg.auxiliares.map(async (a) => ({ nome: a.nome, ativo: await auxiliarAtivo(a), doCanvas: Boolean(await pidDoAuxiliar(a)) })));
}

// Sobe o que não está no ar. Sem shell; a saída vai para um log na pasta de dados (o erro aparece no botão).
async function iniciarAuxiliares(cfg) {
  const erros = [];
  for (const a of cfg.auxiliares) {
    if (await auxiliarAtivo(a)) continue;
    const log = path.join(app.getPath('userData'), `servico-${a.nome.replace(/[^\w-]/g, '_')}.log`);
    let fd;
    try { fd = fs.openSync(log, 'w'); } catch { fd = 'ignore'; }
    const proc = await new Promise((ok) => {
      const p = require('child_process').spawn(a.comando, a.args, { detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
      p.once('spawn', () => ok(p));
      p.once('error', (e) => ok({ erro: e.message }));
    });
    if (typeof fd === 'number') try { fs.closeSync(fd); } catch {}
    if (proc.erro) { erros.push(`${a.nome}: ${proc.erro}`); continue; }
    proc.unref();
    gravarProcesso(a.chave, proc.pid);
    if (TESTE) console.log('[teste] auxiliar iniciado:', a.nome, proc.pid);
    let no = false;
    for (let i = 0; i < 30 && !no && proc.exitCode === null; i++) { await esperarMs(500); no = await auxiliarAtivo(a); }
    if (!no) {
      let ultima = '';
      try { ultima = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).pop() || ''; } catch {}
      erros.push(`${a.nome} não subiu${ultima ? `: ${ultima.slice(0, 160)}` : ''}`);
    }
  }
  return erros;
}

// Fecha só os auxiliares que o próprio canvas abriu (conferindo o executável do pid).
async function pararAuxiliares(cfg) {
  for (const a of cfg.auxiliares) {
    const pid = await pidDoAuxiliar(a);
    if (pid) await new Promise((ok) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000 }, () => ok()));
    gravarProcesso(a.chave, null);
  }
}

function avisarServico(espaco, r) {
  enviar('servico:estado', espaco, r);
  return r;
}

async function verificarServico(espaco) {
  const cfg = await configServico(espaco);
  if (!cfg) return { estado: 'nenhum' };
  if (cfg.erro) return { estado: 'erro', detalhe: cfg.erro };
  if (servicoOcupado.has(espaco)) return { estado: servicoOcupado.get(espaco) };
  const r = await docker(['inspect', '-f', '{{.State.Running}}', cfg.container], 15000);
  if (!r.ok) {
    return /no such object/i.test(r.erro) ? { estado: 'parado', detalhe: 'container ainda não criado' }
      : { estado: 'sem docker', detalhe: r.erro.split('\n')[0] || 'o Docker não respondeu' };
  }
  if (r.saida !== 'true') return { estado: 'parado' };
  if (!cfg.saude || (await saudavel(cfg.saude))) return { estado: 'rodando', auxiliares: await estadoAuxiliares(cfg) };
  return { estado: 'subindo', detalhe: 'container de pé, esperando responder' };
}

// Página do serviço no Chrome do espaço (o mesmo que a Katarina usa pelo MCP navegador): foca a aba se já
// existir, senão abre uma. Espera o Chrome subir e terminar de reabrir as abas salvas.
async function abrirPaginaServico(espaco, url) {
  const n = navegadorDe(espaco);
  n.acordar();
  for (let i = 0; i < 80 && !(n.estado === 'ok' && n.abasRestauradas && Date.now() > n.seguirDepoisDe); i++) await esperarMs(500);
  if (n.estado !== 'ok') return false;
  const base = url.replace(/\/+$/, '');
  let aba = [...n.abas.values()].find((a) => a.url.startsWith(base));
  if (!aba) {
    try { aba = await (await fetch(`${n.url}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json(); } catch { return false; }
  }
  // Aba reaberta com o canvas pode ter carregado com o serviço fora do ar (página de erro do Chrome), e aba nova
  // do /json/new não manda quadros até a página ser pintada de novo. Nos dois casos: conexão nova e carrega a
  // página por ela (a transmissão só volta assim; testado na fase "servico" da bateria).
  try { n.ws?.close(); } catch {}
  n.ws = null;
  n.alvo = null;
  n.conectarAba(aba);
  for (let i = 0; i < 20 && n.ws?.readyState !== 1; i++) await esperarMs(150);
  await n.cdpPedir('Page.bringToFront');
  await n.cdpPedir('Page.navigate', { url: aba.url?.startsWith(base) ? aba.url : url });
  return true;
}

async function iniciarServico(espaco) {
  if (servicoOcupado.has(espaco)) return;
  const cfg = await configServico(espaco);
  if (!cfg || cfg.erro) { avisarServico(espaco, { estado: 'erro', detalhe: cfg?.erro || 'projeto sem serviço' }); return; }
  servicoOcupado.set(espaco, 'subindo');
  avisarServico(espaco, { estado: 'subindo' });
  try {
    let r = await docker(['start', cfg.container], 60000);
    if (!r.ok && /no such container/i.test(r.erro)) {
      // Primeira vez: cria o container (os dados ficam no volume). Pode baixar a imagem: prazo longo.
      r = await docker(['run', '-d', '--name', cfg.container,
        ...(cfg.portas || []).flatMap((p) => ['-p', p]),
        ...(cfg.volumes || []).flatMap((v) => ['-v', v]),
        ...cfg.env.flatMap((e) => ['-e', e]),
        cfg.imagem], 15 * 60000);
    }
    if (!r.ok) throw new Error(r.erro.split('\n')[0] || 'o docker falhou');
    const prazo = Date.now() + 3 * 60000;
    while (cfg.saude && !(await saudavel(cfg.saude))) {
      if (Date.now() > prazo) throw new Error(`${cfg.saude} não respondeu em 3 min`);
      await esperarMs(1500);
    }
    if (cfg.auxiliares.length) avisarServico(espaco, { estado: 'subindo', detalhe: `subindo ${cfg.auxiliares.map((a) => a.nome).join(', ')}` });
    const erros = await iniciarAuxiliares(cfg);
    servicoOcupado.delete(espaco);
    avisarServico(espaco, { estado: 'rodando', auxiliares: await estadoAuxiliares(cfg), detalhe: erros.join(' · ') });
    if (TESTE) console.log('[teste] serviço rodando:', espaco, cfg.container, erros.join(' · '));
    if (cfg.abrir) await abrirPaginaServico(espaco, cfg.abrir);
  } catch (e) {
    servicoOcupado.delete(espaco);
    avisarServico(espaco, { estado: 'erro', detalhe: e.message });
  }
}

async function pararServico(espaco) {
  if (servicoOcupado.has(espaco)) return;
  const cfg = await configServico(espaco);
  if (!cfg || cfg.erro) return;
  servicoOcupado.set(espaco, 'parando');
  avisarServico(espaco, { estado: 'parando' });
  await pararAuxiliares(cfg);
  const r = await docker(['stop', cfg.container], 90000);
  servicoOcupado.delete(espaco);
  avisarServico(espaco, r.ok ? { estado: 'parado' } : { estado: 'erro', detalhe: r.erro.split('\n')[0] });
}

ipcMain.handle('servico:estado', async (_e, espaco) => avisarServico(espaco, await verificarServico(espaco)));
ipcMain.on('servico:iniciar', (_e, espaco) => iniciarServico(espaco));
ipcMain.on('servico:parar', (_e, espaco) => pararServico(espaco));
// Auxiliar que caiu com o serviço rodando (ex.: túnel fechado): sobe só ele, sem recarregar a página do serviço.
ipcMain.handle('servico:auxiliares', async (_e, espaco) => {
  const cfg = await configServico(espaco);
  if (!cfg || cfg.erro || servicoOcupado.has(espaco)) return null;
  const erros = await iniciarAuxiliares(cfg);
  return avisarServico(espaco, { estado: 'rodando', auxiliares: await estadoAuxiliares(cfg), detalhe: erros.join(' · ') });
});
ipcMain.handle('servico:abrir', async (_e, espaco) => {
  const cfg = await configServico(espaco);
  return Boolean(cfg?.abrir) && abrirPaginaServico(espaco, cfg.abrir);
});

// Qualquer .md que mudar no vault (Obsidian, Katarina pelo terminal ou pelo Telegram) avisa a tela.
function vigiarVault() {
  if (!VAULT) return;
  const mudados = new Set();
  let espera = null;
  try {
    fs.watch(VAULT, { recursive: true }, (_ev, nome) => {
      if (!nome || !nome.endsWith('.md') || nome.startsWith('.obsidian')) return;
      mudados.add(nome.replace(/\\/g, '/'));
      clearTimeout(espera);
      espera = setTimeout(() => {
        enviar('vault:mudou', [...mudados]);
        mudados.clear();
      }, 400);
    });
  } catch (e) {
    console.log('não deu para vigiar o vault:', e.message);
  }
}

// ---------- Progresso dos renders (renders.js) ----------
ipcMain.handle('renders:listar', () => renders.listar(PASTA_RENDERS));
ipcMain.on('renders:remover', (_e, id) => renders.remover(PASTA_RENDERS, id));

// ---------- API local: a Katarina abre sessões no canvas ----------
// Só em 127.0.0.1 e com token: a ferramenta canvas_abrir_sessao lê porta e token de dados/canvas.json.
// O cabeçalho próprio também impede que uma página da web (que não sabe o token) chame a API.

const API_PORTA = TESTE ? 9344 : 9334;
const ARQUIVO_API = TESTE ? path.join(os.tmpdir(), 'katarina-canvas-teste-api.json') : 'C:\\Users\\User\\Katarina\\dados\\canvas.json';
const TOKEN_API = require('crypto').randomBytes(24).toString('hex');

// ---------- Responder pelo celular ----------
// A Katarina do Telegram lista as sessões que esperam (/sessoes) e responde por elas (/responder): aperta a
// opção do menu de permissão do Claude Code ou digita um texto. A tela vem do xterm da página, em texto puro.
const pedidosDeTela = new Map();
let proximoPedidoDeTela = 1;
ipcMain.on('pty:tela', (_e, pedido, linhas) => {
  pedidosDeTela.get(pedido)?.(Array.isArray(linhas) ? linhas.map(String) : null);
  pedidosDeTela.delete(pedido);
});
function lerTela(id, n = 30) {
  if (!janela || janela.isDestroyed()) return Promise.resolve(null);
  const pedido = proximoPedidoDeTela++;
  return new Promise((ok) => {
    // Sem as linhas vazias do fim (depois de um "cls" o texto fica no alto da tela).
    pedidosDeTela.set(pedido, (linhas) => {
      while (linhas?.length && !linhas[linhas.length - 1].trim()) linhas.pop();
      ok(linhas);
    });
    enviar('pty:pedir-tela', pedido, id, n);
    setTimeout(() => { if (pedidosDeTela.delete(pedido)) ok(null); }, 1500);
  });
}
const codigoDe = (id) => id.slice(-4);
const textoDaTela = (linhas) => (linhas || []).map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

// Opções do menu de permissão na tela ("❯ 1. Yes", "2. Yes, and don't ask again…", "3. No…").
// Só conta como menu se tiver um "Yes" e um "No".
function opcoesDePermissao(linhas) {
  const opcoes = [];
  for (const l of linhas || []) {
    const m = l.match(/^[\s│|]*(?:[❯›>]\s*)?(\d)\.\s+(.+?)[\s│|]*$/);
    if (m) opcoes.push({ numero: m[1], texto: m[2] });
  }
  const ok = opcoes.some((o) => /^(yes|sim)\b/i.test(o.texto)) && opcoes.some((o) => /^(no|não)\b/i.test(o.texto));
  return ok ? opcoes : [];
}

// O pedido em si (ferramenta e comando), para o aviso no Telegram: as linhas acima do menu.
function trechoDoPedido(linhas) {
  if (!linhas) return '';
  const limpas = linhas.map((l) => l.replace(/[│╭╮╰╯─]+/g, ' ').trim()).filter(Boolean);
  const inicioMenu = limpas.findIndex((l) => /^(?:[❯›>]\s*)?1\.\s/.test(l));
  const fim = inicioMenu >= 0 ? inicioMenu : limpas.length;
  return limpas.slice(Math.max(0, fim - 8), fim).join('\n').slice(-700);
}

function acharTerminal(sessao) {
  const s = String(sessao || '').trim();
  if (terminais.has(s)) return s;
  const candidatos = [...terminais.keys()].filter((id) => id.endsWith(s));
  return candidatos.length === 1 ? candidatos[0] : null;
}

async function listarSessoesParaResposta(todas) {
  const lista = [];
  for (const [id, t] of terminais) {
    if (!todas && !t.aviso) continue;
    const linhas = await lerTela(id, 30);
    const opcoes = opcoesDePermissao(linhas);
    lista.push({
      sessao: codigoDe(id),
      projeto: nomeDaSessao(t),
      esperando: t.aviso?.tipo === 'permissao' ? 'permissão' : t.aviso?.tipo === 'vez' ? 'sua vez' : null,
      mensagem: t.aviso?.mensagem || null,
      trabalhando: t.sessao?.status === 'busy',
      menu: opcoes.map((o) => `${o.numero}. ${o.texto}`),
      tela: textoDaTela(linhas?.slice(-20)),
    });
  }
  return lista;
}

async function responderSessao(p) {
  const id = acharTerminal(p.sessao);
  if (!id) return { erro: `Sessão "${p.sessao}" não encontrada (use o código de /sessoes).` };
  const t = terminais.get(id);
  const resposta = String(p.resposta || '').trim().toLowerCase();
  const linhas = await lerTela(id, 30);
  const opcoes = opcoesDePermissao(linhas);
  let enviado;
  if (['permitir', 'permitir sempre', 'negar'].includes(resposta)) {
    if (!opcoes.length) return { erro: 'A sessão não está num menu de permissão agora.', tela: textoDaTela(linhas?.slice(-20)) };
    const escolha = resposta === 'negar' ? opcoes.find((o) => /^(no|não)\b/i.test(o.texto))
      : resposta === 'permitir sempre' ? opcoes.find((o) => /don.?t ask|always|sempre|não pergunt/i.test(o.texto))
        : opcoes.find((o) => /^(yes|sim)\b/i.test(o.texto) && !/don.?t ask|always|sempre|não pergunt/i.test(o.texto));
    if (!escolha) return { erro: `O menu não tem a opção "${resposta}".`, menu: opcoes.map((o) => `${o.numero}. ${o.texto}`) };
    t.proc.write(escolha.numero);
    enviado = `${escolha.numero}. ${escolha.texto}`;
  } else if (resposta === 'texto') {
    const texto = String(p.texto || '').replace(/[\r\n]+/g, ' ').trim();
    if (!texto) return { erro: 'Texto vazio.' };
    if (opcoes.length) return { erro: 'A sessão está num menu de permissão: responda permitir, permitir sempre ou negar antes.', menu: opcoes.map((o) => `${o.numero}. ${o.texto}`) };
    t.proc.write(texto);
    await new Promise((ok) => setTimeout(ok, 150));
    t.proc.write('\r');
    enviado = texto;
  } else {
    return { erro: 'resposta deve ser: permitir, permitir sempre, negar ou texto.' };
  }
  registrarAviso('resposta pelo celular', nomeDaSessao(t), JSON.stringify(enviado));
  definirAviso(id, null);
  await new Promise((ok) => setTimeout(ok, 1500));
  return { ok: true, sessao: codigoDe(id), projeto: nomeDaSessao(t), enviado, tela: textoDaTela((await lerTela(id, 30))?.slice(-12)) };
}

function iniciarApi() {
  const servidor = require('http').createServer((req, res) => {
    const responder = (codigo, obj) => {
      res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (req.method !== 'POST' || !['/sessao', '/evento', '/status', '/sessoes', '/responder', '/midia'].includes(req.url)) return responder(404, { erro: 'não encontrado' });
    if (req.headers['x-katarina-token'] !== TOKEN_API) return responder(403, { erro: 'token inválido' });
    let corpo = '';
    req.on('data', (d) => {
      corpo += d;
      if (corpo.length > 200000) req.destroy();
    });
    req.on('end', async () => {
      let p;
      try { p = JSON.parse(corpo); } catch { return responder(400, { erro: 'JSON inválido' }); }
      if (req.url === '/status') {
        // status.js (barra de status): custo e tokens da sessão, do próprio Claude Code.
        const id = [...terminais].find(([, t]) => t.sessao?.sessionId === p.sessionId)?.[0];
        const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        const uso = { custo: num(p.custo), entrada: num(p.entrada), saida: num(p.saida), contexto: num(p.contexto), limite: num(p.limite) };
        const t = id && terminais.get(id);
        if (t && JSON.stringify(t.uso) !== JSON.stringify(uso)) {
          t.uso = uso;
          enviar('sessao:uso', id, uso);
        }
        return responder(200, { ok: true, terminal: Boolean(id) });
      }
      if (req.url === '/evento') {
        // Hook Notification (aviso.js): a sessão parou esperando o usuário.
        return responder(200, { ok: true, terminal: Boolean(receberEvento(p)) });
      }
      if (req.url === '/sessoes') return responder(200, { sessoes: await listarSessoesParaResposta(Boolean(p.todas)) });
      if (req.url === '/responder') {
        const r = await responderSessao(p);
        return responder(r.erro ? 400 : 200, r);
      }
      if (req.url === '/midia') {
        // Ferramenta canvas_mostrar: põe vídeos, imagens e áudios no espaço de quem pediu.
        const itens = (Array.isArray(p.arquivos) ? p.arquivos : []).slice(0, 20).map((a) => midia.info(a));
        const dono = p.pid ? await arvoreDeProcessos().then((arv) => (arv ? terminalAncestral(arv, Number(p.pid)) : null)) : null;
        for (const i of itens) if (i) enviar('midia:nova', dono, i);
        const achados = itens.filter(Boolean).length;
        return responder(achados ? 200 : 400, achados ? { ok: true, mostrados: achados, recusados: itens.length - achados } : { erro: 'nenhum vídeo, imagem ou áudio encontrado nesses caminhos' });
      }
      const cwd = p.cwd && fs.existsSync(p.cwd) ? p.cwd : 'C:\\Users\\User\\Katarina';
      // Quem pediu: sobe a árvore a partir do processo da ferramenta (MCP katarina -> claude -> terminal).
      const pai = p.pid ? await arvoreDeProcessos().then((arv) => (arv ? terminalAncestral(arv, Number(p.pid)) : null)) : null;
      const titulo = String(p.titulo || path.basename(cwd)).slice(0, 60);
      enviar('sessao:abrir', { pai, titulo, cwd, prompt: p.prompt ? String(p.prompt) : '' });
      responder(200, { ok: true, titulo, cwd, ligadaAoPedido: Boolean(pai) });
    });
  });
  servidor.on('error', (e) => console.log('API do canvas:', e.message));
  servidor.listen(API_PORTA, '127.0.0.1', () => {
    fs.writeFileSync(ARQUIVO_API, JSON.stringify({ porta: API_PORTA, token: TOKEN_API }));
  });
}

// ---------- Janela ----------

function criarJanela() {
  janela = new BrowserWindow({
    width: 1600,
    height: 950,
    backgroundColor: '#120e15',
    title: 'Katarina Canvas',
    icon: path.join(__dirname, 'icone.png'),
    // backgroundThrottling: os terminais e subagentes seguem atualizando com a janela em segundo plano.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false },
  });
  janela.removeMenu();
  // A janela só mostra o canvas. Um link clicado (numa nota, por exemplo) abre no navegador padrão:
  // se a janela navegasse para um site, ele herdaria a ponte do app (window.canvas) e os terminais.
  const abrirFora = (url) => {
    if (!/^https?:\/\//i.test(url)) return;
    if (TESTE) console.log('[teste] abriria fora:', url);
    else shell.openExternal(url);
  };
  janela.webContents.setWindowOpenHandler(({ url }) => {
    abrirFora(url);
    return { action: 'deny' };
  });
  janela.webContents.on('will-navigate', (ev, url) => {
    ev.preventDefault();
    abrirFora(url);
  });
  janela.loadFile(path.join(__dirname, 'index.html'));
  janela.on('closed', () => { janela = null; });
}

// Modo de teste: KC_TESTE=<pasta> KC_PROMPT=<texto>. Espera o claude do primeiro terminal ficar pronto,
// manda o prompt, tira prints na pasta e fecha quando os subagentes terminam (ou em 4 minutos).
async function rodarTeste(pasta) {
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const print = async (nome) => {
    // stayHidden/stayAwake: captura mesmo com a janela atrás de outras (senão o Chromium não desenha e trava).
    const img = await Promise.race([
      janela.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }),
      esperar(10000).then(() => null),
    ]);
    if (!img) { console.log('[teste] print', nome, 'não saiu (timeout)'); return; }
    fs.writeFileSync(path.join(pasta, `${nome}.png`), img.toPNG());
    const vp = await janela.webContents.executeJavaScript("document.querySelector('.react-flow__viewport')?.style.transform");
    console.log('[teste] print', nome, 'viewport:', vp, 'zoom da página:', janela.webContents.getZoomFactor());
  };
  const inicio = Date.now();
  if (process.env.KC_TESTE_SUITE) {
    try {
      await require('./teste-suite.js')(process.env.KC_TESTE_SUITE, {
        janela, terminais, definirAviso, receberEvento, esperar, print, VAULT, navegadores, avisosDeTeste, anotarArquivo, PASTA_RENDERS, comandoClaude, ia,
      });
    } catch (e) {
      console.log('[suite] ERRO (a bateria parou):', e.stack || e.message);
    }
    setTimeout(() => app.exit(0), 8000); // com a tela coberta o Chromium às vezes trava ao fechar
    app.quit();
    return;
  }
  let t;
  while (Date.now() - inicio < 60000) {
    t = [...terminais.values()][0];
    if (t?.sessao) break;
    await esperar(1000);
  }
  if (!t?.sessao) { console.log('[teste] claude não ficou pronto'); await print('falhou'); app.quit(); return; }
  await esperar(4000);
  await print('1-pronto');
  t.proc.write(process.env.KC_PROMPT || 'oi');
  await esperar(800);
  t.proc.write('\r');
  let trabalhou = false;
  for (let i = 2; Date.now() - inicio < 240000; i++) {
    await esperar(15000);
    await print(`${i}-andamento`);
    trabalhou ||= t.sessao?.status === 'busy';
    const ags = [...t.agentes.values()].filter((a) => !a.ignorado);
    if (trabalhou && t.sessao?.status === 'idle' && ags.every((a) => a.status === 'concluido')) break;
  }
  await esperar(Number(process.env.KC_ESPERA_FINAL || 3000));
  await print('final');
  app.quit();
}

// O teste usa dados próprios: não mexe no layout salvo de quem usa o app. KC_TESTE_LIMPAR=1 começa do zero.
if (TESTE) {
  const pastaTeste = path.join(os.tmpdir(), 'katarina-canvas-teste');
  if (process.env.KC_TESTE_LIMPAR) {
    for (const p of [pastaTeste, PERFIL_GERAL, PERFIS_PROJETOS, PASTA_RENDERS]) fs.rmSync(p, { recursive: true, force: true });
  }
  app.setPath('userData', pastaTeste);
}

// Mesmo id dos atalhos (criar-atalho.js): a janela aberta agrupa com o ícone fixado na barra de tarefas.
app.setAppUserModelId('Katarina.Canvas');

// Uma cópia só: duas disputariam o mesmo Chrome (porta e perfil). Abrir de novo só traz a janela para frente.
const copiaUnica = process.env.KC_TESTE || app.requestSingleInstanceLock();
if (!copiaUnica) app.quit();
app.on('second-instance', () => {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.focus();
});

app.whenReady().then(() => {
  if (!copiaUnica) return;
  escreverArquivoHooks();
  midia.iniciar(() => janela);
  navegadorDe('geral'); // o do Geral sobe sempre: os logins dele são copiados para os dos projetos
  iniciarApi();
  vigiarVault();
  criarJanela();
  renders.vigiar(PASTA_RENDERS, (lista) => enviar('renders:mudou', lista));
  setInterval(atualizarSessoes, 1500);
  setInterval(() => { atualizarAgentes(); avisarAtivos(); }, 1000);
  setInterval(conferirPermissoes, 2000); // só trabalha com um pedido aberto
  setInterval(hibernarOciosos, Math.min(60000, HIBERNAR_DEPOIS));
  if (process.env.KC_TESTE) janela.webContents.once('did-finish-load', () => rodarTeste(process.env.KC_TESTE));
});

app.on('window-all-closed', () => app.quit());

// Vale para qualquer saída (janela fechada ou app.quit): encerra terminais e Chrome e apaga o acesso à API.
app.on('before-quit', () => { saindo = true; });

app.on('will-quit', () => {
  for (const t of terminais.values()) { try { t.proc.kill(); } catch {} }
  for (const n of navegadores.values()) n.encerrar();
  if (esperaGravarEspacos) gravarEspacosJa();
  if (copiaUnica) { try { fs.unlinkSync(ARQUIVO_API); } catch {} }
});
