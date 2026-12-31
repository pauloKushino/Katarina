// Bateria de testes do canvas (modo de teste, sem gastar sessões do Claude: KC_TESTE_SEM_CLAUDE=1).
// Fase 1 mexe em tudo e grava o layout; fase 2 reabre o app com os mesmos dados e confere o que voltou.
// Rodar: KC_TESTE=<pasta-prints> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=1 npx electron .  (depois =2)
const fs = require('fs');
const path = require('path');

module.exports = async function suite(fase, c) {
  const { janela, terminais, definirAviso, esperar, VAULT, navegadores } = c;
  // Print com a janela coberta (usuário usando o PC) falha: registra e segue, sem derrubar a bateria.
  const print = async (nome) => { try { await c.print(nome); } catch (e) { console.log(`[suite] (print ${nome} não saiu: ${e.message})`); } };
  const resultados = [];
  const checar = (nome, ok, detalhe = '') => {
    resultados.push({ nome, ok });
    console.log(`[suite] ${ok ? 'OK  ' : 'FALHOU'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
  };
  const js = (codigo) => janela.webContents.executeJavaScript(codigo).catch((e) => `erro: ${e.message}`);
  const visivel = `[...document.querySelectorAll('.caixa-espaco')].find((x) => x.style.display !== 'none')`;
  const clicar = (seletor, texto) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(seletor)})].find((x) => x.textContent.includes(${JSON.stringify(texto)})); if (b) b.click(); return Boolean(b); })()`);
  const abaLateral = (nome) => clicar('.abas-lateral button', nome);
  const abrirProjeto = async (nome) => { await abaLateral('Projetos'); await esperar(300); return clicar('.item-projeto', nome); };
  // Abre o menu ☰ do projeto e clica na opção (as opções começam pelo rótulo)
  const opcaoDoMenu = async (nome, rotulo) => {
    const linha = `[...document.querySelectorAll('.linha-projeto')].find((x) => x.querySelector('.nome')?.textContent === ${JSON.stringify(nome)})`;
    if (!(await js(`Boolean(${linha})`))) return false;
    await js(`${linha}.querySelector('.menu-projeto').click()`);
    await esperar(300);
    return js(`(() => { const b = [...document.querySelectorAll('.opcoes-projeto button')].find((x) => x.textContent.startsWith(${JSON.stringify(rotulo)})); if (b) b.click(); return Boolean(b); })()`);
  };
  const tiposVisiveis = () => js(`[...${visivel}.querySelectorAll('.react-flow__node')].map((n) => [...n.classList].find((c) => c.startsWith('react-flow__node-')).replace('react-flow__node-', '')).sort().join(',')`);
  const terminaisVisiveis = () => js(`[...${visivel}.querySelectorAll('.react-flow__node-terminal')].map((n) => n.getAttribute('data-id'))`);
  // Abas do Chrome de um espaço (cada espaço tem o seu).
  const abas = async (espaco = 'p:GarimpaTech') => (await (await fetch(`${navegadores.get(espaco).url}/json/list`)).json()).filter((a) => a.type === 'page').map((a) => a.url);

  await esperar(5000);

  if (fase === '1') {
    // Cookie de teste no Chrome do Geral: deve chegar ao Chrome do projeto quando ele abrir
    const geral = navegadores.get('geral');
    for (let i = 0; i < 20 && geral.ws?.readyState !== 1; i++) await esperar(500);
    await geral.cdpPedir('Network.setCookie', { name: 'kc_teste', value: 'login-do-geral', domain: 'example.com', path: '/', secure: true, expires: Date.now() / 1000 + 3600 });

    // Projetos e espaço novo
    const nomes = await js(`[...document.querySelectorAll('.item-projeto .nome')].map((x) => x.textContent)`);
    checar('barra lista os projetos', nomes.includes('Geral') && nomes.includes('GarimpaTech'), nomes.join(' | '));
    checar('abre o GarimpaTech', await abrirProjeto('GarimpaTech'));
    await esperar(3000);
    checar('espaço novo: terminal, nota, navegador e git', (await tiposVisiveis()) === 'git,navegador,nota,olho,terminal', await tiposVisiveis());
    const h1 = await js(`${visivel}.querySelector('.corpo-nota h1')?.textContent`);
    checar('nota renderizada', h1 === 'GarimpaTech', h1);
    const branch = await js(`${visivel}.querySelector('.bloco.git .cabecalho .sub')?.textContent || ''`);
    checar('bloco Git mostra a branch do projeto', branch.length > 0, branch);

    // Git num repositório temporário: arquivo alterado e arquivo novo, com diff
    const repo = path.join(require('os').tmpdir(), `kc-teste-repo-${Date.now()}`);
    fs.mkdirSync(repo);
    const { execFileSync } = require('child_process');
    const g = (...a) => execFileSync('git', ['-c', 'user.name=teste', '-c', 'user.email=t@t', ...a], { cwd: repo });
    g('init', '-q', '-b', 'v1.2-teste');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'linha antiga\n');
    g('add', '.');
    g('commit', '-q', '-m', 'primeiro commit');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'linha nova\n');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'arquivo novo\n');
    const est = await js(`window.canvas.gitEstado(${JSON.stringify(repo)})`);
    checar('git: branch com ponto e arquivos alterados', est?.branch === 'v1.2-teste' && est.arquivos.length === 2 && est.commits[0]?.assunto === 'primeiro commit', JSON.stringify(est).slice(0, 120));
    const diffA = String(await js(`window.canvas.gitDiff(${JSON.stringify(repo)}, 'a.txt', ' M')`));
    const diffB = String(await js(`window.canvas.gitDiff(${JSON.stringify(repo)}, 'b.txt', '??')`));
    checar('git: diff do alterado e conteúdo do novo', diffA.includes('-linha antiga') && diffA.includes('+linha nova') && diffB.includes('+arquivo novo'));
    checar('git: recusa arquivo fora da pasta', (await js(`window.canvas.gitDiff(${JSON.stringify(repo)}, '../../Windows/win.ini', '??')`)) === '');
    try { fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    const proj = navegadores.get('p:GarimpaTech');
    checar('projeto tem Chrome próprio (outra porta)', Boolean(proj) && proj.porta !== geral.porta, proj && `${geral.porta} / ${proj.porta}`);
    for (let i = 0; i < 20 && proj?.ws?.readyState !== 1; i++) await esperar(500);
    await esperar(1500);
    const cookies = await proj?.cdpPedir('Network.getCookies', { urls: ['https://example.com/'] });
    checar('logins do Geral copiados para o projeto', Boolean(cookies?.cookies?.some((k) => k.name === 'kc_teste')));

    // Terminal de verdade (PowerShell recebe o que é digitado e responde)
    const [idTerm] = await terminaisVisiveis();
    await js(`window.canvas.escrever(${JSON.stringify(idTerm)}, 'echo kc-eco-$((6*7))\\r')`);
    await esperar(2500);
    const tela = await js(`${visivel}.querySelector('.react-flow__node-terminal .xterm-rows')?.textContent || ''`);
    checar('terminal executa comando', tela.includes('kc-eco-42'));

    // Aviso "sua vez": resposta automática do terminal não apaga; tecla do usuário apaga
    definirAviso(idTerm, { tipo: 'vez' });
    await esperar(500);
    checar('aviso aparece no bloco', await js(`Boolean(${visivel}.querySelector('.bloco.esperando-vez'))`));
    checar('selo no topo', (await js(`document.querySelector('.topo-lateral .selo-espera')?.textContent || ''`)).includes('1'));
    await js(`window.canvas.escrever(${JSON.stringify(idTerm)}, '\\x1b[I\\x1b[O')`);
    await esperar(400);
    checar('foco do terminal não apaga o aviso', await js(`Boolean(${visivel}.querySelector('.bloco.esperando-vez'))`));
    await js(`window.canvas.escrever(${JSON.stringify(idTerm)}, ' ')`);
    await esperar(400);
    checar('tecla do usuário apaga o aviso', !(await js(`Boolean(${visivel}.querySelector('.bloco.esperando-vez'))`)));

    // Tarefas: nota temporária no vault aparece sozinha; a caixinha conclui no arquivo
    const rel = 'Inbox/zz-teste-canvas.md';
    const abs = path.join(VAULT, rel);
    fs.writeFileSync(abs, '# teste do canvas\n\n- [ ] zz tarefa de teste do canvas\n');
    try {
      await abaLateral('Tarefas');
      await esperar(300);
      await js(`(() => { const f = document.querySelector('.filtro input'); if (f && f.checked) f.click(); })()`);
      await esperar(1800);
      const achou = await js(`[...document.querySelectorAll('.item-tarefa')].some((x) => x.textContent.includes('zz tarefa de teste do canvas'))`);
      checar('tarefa nova aparece sem recarregar', achou);
      await js(`[...document.querySelectorAll('.item-tarefa')].find((x) => x.textContent.includes('zz tarefa de teste do canvas'))?.querySelector('input').click()`);
      await esperar(1500);
      const texto = fs.readFileSync(abs, 'utf8');
      checar('caixinha conclui no vault', /- \[x\] zz tarefa de teste do canvas ✅ \d{4}-\d{2}-\d{2}/.test(texto), texto.split('\n')[2]);
      await esperar(1000);
      checar('tarefa concluída sai da lista', !(await js(`[...document.querySelectorAll('.item-tarefa')].some((x) => x.textContent.includes('zz tarefa de teste do canvas'))`)));
    } finally {
      fs.unlinkSync(abs);
    }

    // Soltar tarefa no canvas: bloco da tarefa + sessão ligada
    const antes = (await terminaisVisiveis()).length;
    await js(`(() => {
      const area = ${visivel}.querySelector('.area'); const r = area.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.setData('application/x-katarina-tarefa', JSON.stringify({ texto: 'zz tarefa solta', caminho: 'Teste.md', numero: 0 }));
      area.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.left + 100, clientY: r.top + 500, bubbles: true }));
    })()`);
    await esperar(1500);
    checar('soltar tarefa cria bloco e sessão', (await terminaisVisiveis()).length === antes + 1
      && await js(`Boolean(${visivel}.querySelector('.react-flow__node-tarefa')) && Boolean(${visivel}.querySelector('.react-flow__edge.ligacao.tarefa'))`));

    // + Sessão e fechar
    const n1 = terminais.size;
    await js(`[...${visivel}.querySelectorAll('.barra button')].find((b) => b.textContent.includes('Nova conversa')).click()`);
    await esperar(1500);
    checar('+ Sessão abre um terminal no espaço visível', terminais.size === n1 + 1 && (await terminaisVisiveis()).length === antes + 2, `${n1} -> ${terminais.size}`);
    // Fecha a sessão aberta pelo "+ Sessão" (título = nome da pasta), não a da tarefa.
    await js(`[...${visivel}.querySelectorAll('.react-flow__node-terminal')].find((n) => n.querySelector('.cabecalho strong').textContent === 'bot_gamer_hardware').querySelector('.fechar').click()`);
    await esperar(1500);
    checar('fechar o bloco encerra o terminal', terminais.size === n1, `${terminais.size}`);

    // Navegador: abrir página, Ctrl+C, trocar de espaço e voltar com as abas do projeto
    await js(`window.canvas.navIr('p:GarimpaTech', 'example.com')`);
    await esperar(4000);
    checar('navega pela barra de endereço', (await abas()).some((u) => u.startsWith('https://example.com')));
    await js(`window.canvas.navAtalho('p:GarimpaTech', { key: 'a', code: 'KeyA', keyCode: 65, modificadores: 2, comando: 'selectAll' })`);
    await esperar(500);
    const copiado = await js(`window.canvas.navCopiar('p:GarimpaTech')`);
    checar('Ctrl+A / Ctrl+C copiam o texto da página', String(copiado).includes('documentation'), String(copiado).slice(0, 40));
    await print('suite-1-garimpatech');
    checar('volta ao Geral', await abrirProjeto('Geral'));
    await esperar(5000);
    const abasGeral = await abas('geral');
    checar('Chrome do Geral não vê as abas do projeto', !abasGeral.some((u) => u.includes('example.com')), abasGeral.join(' '));
    checar('projeto continua com a aba dele (sem trocar abas)', (await abas()).some((u) => u.includes('example.com')));
    await abrirProjeto('GarimpaTech');
    await esperar(5000);
    const abasProjeto = await abas();
    checar('projeto recupera as abas dele', abasProjeto.some((u) => u.includes('example.com')), abasProjeto.join(' '));

    // Segurança: a janela não sai do canvas
    await js(`location.href = 'https://example.com/'`);
    await esperar(1500);
    checar('janela não navega para sites', (await js('location.protocol')) === 'file:');

    // Muita saída no terminal: 20 mil linhas chegam inteiras e a tela continua respondendo
    const [idT] = await terminaisVisiveis();
    const t0 = Date.now();
    await js(`window.canvas.escrever(${JSON.stringify(idT)}, '1..20000 | % { \\"linha-$_\\" }; echo kc-fim-volume\\r')`);
    let viuFim = false;
    for (let i = 0; i < 40 && !viuFim; i++) {
      await esperar(500);
      viuFim = String(await js(`${visivel}.querySelector('.react-flow__node-terminal .xterm-rows')?.textContent || ''`)).includes('kc-fim-volume');
    }
    const resposta = Date.now();
    await js('1 + 1');
    checar('20 mil linhas no terminal sem travar', viuFim && Date.now() - resposta < 1000, `${Math.round((Date.now() - t0) / 1000)}s`);

    // Chrome do canvas cai: volta sozinho e reabre as abas do espaço
    const pidChrome = () => navegadores.get('p:GarimpaTech')?.chrome?.pid;
    const pid = pidChrome();
    if (pid) {
      try { process.kill(pid); } catch {}
      let voltou = false;
      for (let i = 0; i < 30 && !voltou; i++) {
        await esperar(1000);
        voltou = await abas().then((l) => l.some((u) => u.includes('example.com'))).catch(() => false);
      }
      checar('Chrome que caiu volta com as abas', voltou && pidChrome() && pidChrome() !== pid);
    } else {
      checar('Chrome que caiu volta com as abas', false, 'sem pid do Chrome');
    }
    await print('suite-1-fim');
  }

  if (fase === '2') {
    // Reaberto com os mesmos dados: o espaço ativo era o GarimpaTech
    await esperar(3000);
    const tipos = await tiposVisiveis();
    checar('reabre no último espaço com o layout salvo', tipos === 'git,navegador,nota,olho,tarefa,terminal,terminal', tipos);
    checar('ligação da tarefa restaurada', await js(`Boolean(${visivel}.querySelector('.react-flow__edge.ligacao.tarefa'))`));
    await esperar(6000);
    const abasProjeto = await abas();
    checar('abas do projeto restauradas', abasProjeto.some((u) => u.includes('example.com')), abasProjeto.join(' '));
    await print('suite-2-reaberto');
  }

  // Fase 3 (depois da 2, com KC_HIBERNAR_MS curto): fechar projeto, reabrir e hibernação do Chrome
  if (fase === '3') {
    await esperar(3000);
    await js('window.confirm = () => true'); // o × pergunta antes de parar as sessões
    await abrirProjeto('Geral'); // o Geral monta agora (e sobe a sessão dele)
    await esperar(1500);
    const antes = terminais.size;
    await opcaoDoMenu('GarimpaTech', 'Fechar projeto');
    await esperar(2500);
    checar('fechar projeto para as sessões dele', terminais.size === antes - 2, `${antes} -> ${terminais.size}`);
    checar('fechar projeto fecha o Chrome dele', !navegadores.has('p:GarimpaTech'));
    checar('projeto fechado sai da lista de abertos', !(await js(`[...document.querySelectorAll('.item-projeto.aberto')].some((x) => x.textContent.includes('GarimpaTech')) ? 'sim' : ''`)));
    await abrirProjeto('GarimpaTech');
    await esperar(4000);
    const tipos = await tiposVisiveis();
    checar('reabrir traz o layout de volta', tipos === 'git,navegador,nota,olho,tarefa,terminal,terminal', tipos);
    checar('reabrir sobe as sessões de novo', terminais.size === antes, `${terminais.size}`);
    await esperar(6000);
    checar('reabrir traz as abas', (await abas()).some((u) => u.includes('example.com')));

    // Hibernação: projeto escondido e sem terminais
    for (let i = 0; i < 2; i++) {
      await js(`${visivel}.querySelector('.react-flow__node-terminal .fechar')?.click()`);
      await esperar(800);
    }
    await abrirProjeto('Geral');
    let hibernou = false;
    for (let i = 0; i < 30 && !hibernou; i++) { await esperar(1000); hibernou = navegadores.get('p:GarimpaTech')?.hibernando; }
    checar('Chrome do projeto escondido e sem sessões hiberna', hibernou && !navegadores.get('p:GarimpaTech').chrome);
    await abrirProjeto('GarimpaTech');
    let voltou = false;
    for (let i = 0; i < 20 && !voltou; i++) { await esperar(1000); voltou = await abas().then((l) => l.some((u) => u.includes('example.com'))).catch(() => false); }
    checar('ao voltar, o Chrome acorda com as abas', voltou && !navegadores.get('p:GarimpaTech').hibernando);
    await print('suite-3-fim');
  }

  // Fase 4: busca (Ctrl+K), atalhos, aviso fora do canvas, nota editável, + Nota, modelo, arquivos mexidos
  if (fase === '4') {
    await esperar(3000);
    const tecla = (key, extra = {}) => js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, ctrlKey: true, bubbles: true, ...${JSON.stringify(extra)} }))`);
    const digitar = (seletor, valor) => js(`(() => {
      const el = document.querySelector(${JSON.stringify(seletor)}); if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
      el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const enter = (seletor) => js(`document.querySelector(${JSON.stringify(seletor)})?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    const nomeEspaco = () => js(`${visivel}.querySelector('.nome-espaco')?.textContent`);

    // Ctrl+K
    await tecla('k');
    await esperar(400);
    checar('Ctrl+K abre a busca', await js(`Boolean(document.querySelector('.paleta'))`));
    await digitar('.paleta input', 'garimpa');
    await esperar(4000);
    const itens = String(await js(`[...document.querySelectorAll('.item-paleta')].map((b) => b.querySelector('.tipo-paleta').textContent + ':' + b.querySelector('.titulo-paleta').textContent).join(' | ')`));
    checar('busca acha o projeto', itens.includes('projeto:GarimpaTech'), itens.slice(0, 120));
    checar('busca acha notas do vault', itens.includes('nota:'), itens.slice(0, 160));
    await js(`document.querySelector('.paleta input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await esperar(300);
    checar('Esc fecha a busca', !(await js(`Boolean(document.querySelector('.paleta'))`)));

    // Ctrl+1…9 e Ctrl+Shift+N
    await tecla('1');
    await esperar(1500);
    checar('Ctrl+1 abre o Geral', (await nomeEspaco()) === 'Geral', await nomeEspaco());
    const ordem = await js(`[...document.querySelectorAll('.item-projeto .nome')].map((x) => x.textContent)`);
    const iGarimpa = ordem.indexOf('GarimpaTech');
    await tecla(String(iGarimpa + 1));
    await esperar(2500);
    checar(`Ctrl+${iGarimpa + 1} abre o GarimpaTech`, (await nomeEspaco()) === 'GarimpaTech', await nomeEspaco());
    const antes = (await terminaisVisiveis()).length;
    await tecla('N', { shiftKey: true });
    await esperar(2500);
    const depois = (await terminaisVisiveis()).length;
    checar('Ctrl+Shift+N abre uma sessão no espaço visível', depois === antes + 1, `${antes} -> ${depois} (${await nomeEspaco()}, total ${terminais.size})`);

    // Ctrl+Shift+E leva até a sessão esperando (em outro espaço) + aviso fora do canvas
    await abrirProjeto('Geral');
    await esperar(1500);
    const [idGeral] = await terminaisVisiveis();
    await abrirProjeto('GarimpaTech');
    await esperar(1500);
    janela.blur();
    // Mesmo caminho do hook real: pedido de permissão e, logo depois, o "esperando sua resposta" (idle_prompt),
    // que não pode cancelar o aviso no Telegram.
    terminais.get(idGeral).sessao ||= { sessionId: 'teste-aviso' };
    const sid = terminais.get(idGeral).sessao.sessionId;
    c.receberEvento({ sessionId: sid, notificacao: 'permission_prompt', mensagem: 'Claude needs your permission to use Bash' });
    await esperar(500);
    checar('notificação do Windows com o canvas fora de foco', c.avisosDeTeste.some((a) => a.canal === 'windows' && a.corpo.includes('Geral')), JSON.stringify(c.avisosDeTeste.slice(-1)));
    c.receberEvento({ sessionId: sid, notificacao: 'idle_prompt', mensagem: 'Claude is waiting for your input' });
    checar('idle_prompt não rebaixa a permissão', terminais.get(idGeral).aviso?.tipo === 'permissao', JSON.stringify(terminais.get(idGeral).aviso));
    await esperar(Number(process.env.KC_TELEGRAM_MS || 3000) + 1500);
    checar('Telegram quando continua esperando', c.avisosDeTeste.some((a) => a.canal === 'telegram'), JSON.stringify(c.avisosDeTeste.slice(-1)).slice(0, 120));
    await tecla('E', { shiftKey: true });
    await esperar(2000);
    checar('Ctrl+Shift+E vai até a sessão esperando', (await nomeEspaco()) === 'Geral');

    // + Nota (Inbox) e nota editável com proteção contra conflito
    const titulo = `zz teste canvas ${Date.now()}`;
    await js(`[...${visivel}.querySelectorAll('.barra button')].find((b) => b.textContent === 'Nota').click()`);
    await esperar(300);
    await digitar('.barra input.pedido', titulo);
    await enter('.barra input.pedido');
    await esperar(1500);
    const abs = path.join(VAULT, 'Inbox', `${titulo}.md`);
    checar('+ Nota cria no Inbox e abre o bloco', fs.existsSync(abs) && await js(`[...${visivel}.querySelectorAll('.bloco.nota strong')].some((s) => s.textContent === ${JSON.stringify(titulo)})`));
    try {
      const bloco = `[...${visivel}.querySelectorAll('.bloco.nota')].find((b) => b.querySelector('strong').textContent === ${JSON.stringify(titulo)})`;
      await js(`[...${bloco}.querySelectorAll('.cabecalho button')].find((b) => b.textContent === 'Editar').click()`);
      await esperar(400);
      await digitar('.editor-nota', `# ${titulo}\n\ntexto escrito no canvas\n`);
      await js(`[...${bloco}.querySelectorAll('.cabecalho button')].find((b) => b.textContent === 'Gravar').click()`);
      await esperar(1000);
      checar('editar e gravar a nota', fs.readFileSync(abs, 'utf8').includes('texto escrito no canvas'));
      await js(`[...${bloco}.querySelectorAll('.cabecalho button')].find((b) => b.textContent === 'Editar').click()`);
      await esperar(400);
      fs.appendFileSync(abs, 'linha escrita pela Katarina\n'); // a nota muda no disco durante a edição
      await esperar(1500);
      await digitar('.editor-nota', 'versão do canvas que não pode apagar a outra');
      await js(`[...${bloco}.querySelectorAll('.cabecalho button')].find((b) => b.textContent === 'Gravar').click()`);
      await esperar(1000);
      checar('não sobrescreve nota que mudou durante a edição', fs.readFileSync(abs, 'utf8').includes('linha escrita pela Katarina')
        && (await js(`${bloco}.querySelector('.aviso-nota')?.textContent || ''`)).includes('Não gravei'));
    } finally {
      fs.rmSync(abs, { force: true });
    }

    // Modelo "Pesquisa": nota no Inbox + sessão ligada a ela
    const tema = `zz tema ${Date.now()}`;
    await js(`(() => { const s = ${visivel}.querySelector('.barra select.modelos'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'pesquisa'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await esperar(300);
    await digitar('.barra input.pedido', tema);
    await enter('.barra input.pedido');
    await esperar(1500);
    const absPesquisa = path.join(VAULT, 'Inbox', `Pesquisa - ${tema}.md`);
    checar('modelo Pesquisa: nota + sessão ligadas', fs.existsSync(absPesquisa)
      && await js(`[...${visivel}.querySelectorAll('.react-flow__node-terminal strong')].some((s) => s.textContent.startsWith('Pesquisa:'))`));
    fs.rmSync(absPesquisa, { force: true });

    // Arquivos mexidos pela sessão
    c.anotarArquivo(idGeral, terminais.get(idGeral), { type: 'tool_use', name: 'Edit', input: { file_path: 'C:\\Users\\User\\Katarina\\CLAUDE.md' } });
    await esperar(600);
    checar('arquivos mexidos aparecem no bloco', (await js(`${visivel}.querySelector('.cabecalho .arquivos')?.textContent || ''`)).includes('1'));

    // Conversa antiga escolhida na busca: terminal que retoma ela
    const n1 = (await terminaisVisiveis()).length;
    await js(`window.dispatchEvent(new CustomEvent('kc:acao', { detail: { espaco: 'geral', tipo: 'retomar', sessionId: '00000000-0000-0000-0000-000000000000', pasta: 'C:\\\\Users\\\\User\\\\Katarina', titulo: 'conversa antiga' } }))`);
    await esperar(1500);
    checar('retomar conversa da busca abre um terminal', (await terminaisVisiveis()).length === n1 + 1);
    await print('suite-4-fim');
  }

  // Fase 5: Apps, abas do navegador (abrir/fechar) e fechar/reabrir o bloco do navegador.
  if (fase === '5') {
    await abrirProjeto('GarimpaTech');
    await esperar(4000);
    const blocoNav = `${visivel}.querySelector('.react-flow__node-navegador')`;

    await js(`[...${visivel}.querySelectorAll('.barra .apps > button')][0]?.click()`);
    await esperar(500);
    const nomesApps = String(await js(`[...${visivel}.querySelectorAll('.menu-apps .nome-app')].map((x) => x.textContent).join(',')`));
    checar('menu Apps lista os apps padrão', ['Navegador', 'Katarina', 'PowerShell', 'CMD', 'Nota', 'Git', 'Editar apps'].every((n) => nomesApps.includes(n)), nomesApps);
    const antes = (await terminaisVisiveis()).length;
    await js(`[...${visivel}.querySelectorAll('.menu-apps .app')].find((b) => b.textContent.includes('CMD')).click()`);
    await esperar(4000);
    const idsDepois = await terminaisVisiveis();
    const idCmd = idsDepois.find((x) => !terminais.get(x)?.sessao && terminais.get(x));
    const telaCmd = String(await js(`[...${visivel}.querySelectorAll('.react-flow__node-terminal')].map((n) => n.querySelector('.xterm-rows')?.textContent || '').join('\\n')`));
    checar('app CMD abre um terminal com o cmd', idsDepois.length === antes + 1 && /Microsoft Windows|Microsoft Corporation/.test(telaCmd), `${antes} -> ${idsDepois.length} ${idCmd || ''}`);
    checar('menu fecha depois de escolher', !(await js(`Boolean(${visivel}.querySelector('.menu-apps'))`)));

    const n0 = (await abas()).length;
    await js(`${blocoNav}.querySelector('.nova-aba').click()`);
    await esperar(2500);
    const n1 = (await abas()).length;
    checar('+ abre uma aba nova', n1 === n0 + 1, `${n0} -> ${n1}`);
    await js(`[...${blocoNav}.querySelectorAll('.aba')].pop().querySelector('.fechar-aba').click()`);
    await esperar(2500);
    const n2 = (await abas()).length;
    checar('× fecha a aba', n2 === n0, `${n1} -> ${n2}`);
    await print('suite-5-abas');

    await js(`${blocoNav}.querySelector('.cabecalho > .fechar').click()`);
    await esperar(1500);
    checar('× tira o navegador do canvas', !(await js(`Boolean(${blocoNav})`)));
    checar('sem o bloco, o Chrome não fica "na tela"', navegadores.get('p:GarimpaTech')?.naTela === false);
    await js(`[...${visivel}.querySelectorAll('.barra .apps > button')][0]?.click()`);
    await esperar(500);
    await js(`[...${visivel}.querySelectorAll('.menu-apps .app')].find((b) => b.textContent.includes('Navegador')).click()`);
    await esperar(2500);
    checar('app Navegador traz o bloco de volta', await js(`Boolean(${blocoNav})`));
    checar('com o bloco, o Chrome volta a transmitir', navegadores.get('p:GarimpaTech')?.naTela === true);

    await esperar(1500); // layout gravado
    const salvos = JSON.parse(fs.readFileSync(path.join(require('electron').app.getPath('userData'), 'espacos.json'), 'utf8'));
    const terms = (salvos.espacos['p:GarimpaTech']?.nos || []).filter((n) => n.type === 'terminal');
    checar('layout guarda o comando do terminal de app', terms.some((n) => n.comando === 'cmd.exe'), terms.map((n) => n.comando).join(','));

    // Caixa alert da página: aparece no bloco e o OK destrava a aba.
    const nav5 = navegadores.get('p:GarimpaTech');
    nav5.cdp('Runtime.evaluate', { expression: 'setTimeout(() => alert("oi do teste kc"), 50)' });
    await esperar(1500);
    checar('alert da página aparece no bloco', String(await js(`${blocoNav}.querySelector('.dialogo-pagina')?.textContent || ''`)).includes('oi do teste kc'));
    await js(`${blocoNav}.querySelector('.dialogo-pagina button.ok')?.click()`);
    await esperar(1500);
    const vivo = await nav5.cdpPedir('Runtime.evaluate', { expression: '1 + 1', returnByValue: true });
    checar('OK fecha a caixa e a aba volta a responder', !(await js(`Boolean(${blocoNav}.querySelector('.dialogo-pagina'))`)) && vivo?.result?.value === 2);

    // Copiar dentro da página vai para o Windows só logo depois de um gesto do usuário.
    const { clipboard } = require('electron');
    const ler = async () => String(await clipboard.readText()); // devolve Promise em algumas versões do Electron
    const guardado = await ler();
    // Copiar como num site de verdade (https); numa aba about:blank não existe navigator.clipboard.
    nav5.cdp('Page.navigate', { url: 'https://example.com/' });
    await esperar(4000);
    clipboard.writeText('kc-antes');
    nav5.ultimaEntrada = 0;
    nav5.cdp('Runtime.evaluate', { expression: 'navigator.clipboard.writeText("kc-sem-gesto")' });
    await esperar(1000);
    const semGesto = await ler();
    checar('página sem gesto não mexe na área de transferência', semGesto === 'kc-antes', semGesto);
    nav5.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 5, button: 'left', clickCount: 1 });
    nav5.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', clickCount: 1 });
    nav5.cdp('Runtime.evaluate', { expression: 'navigator.clipboard.writeText("kc-copiado-123")' });
    await esperar(1000);
    const comGesto = await ler();
    const pagina = await nav5.cdpPedir('Runtime.evaluate', { expression: 'location.href + " kcCopiar:" + typeof kcCopiar + " clipboard:" + typeof navigator.clipboard', returnByValue: true });
    checar('botão copiar do site chega ao Windows', comGesto === 'kc-copiado-123', `${comGesto} | ${pagina?.result?.value}`);
    clipboard.writeText(guardado); // devolve o que o usuário tinha copiado
    await print('suite-5-fim');
  }

  // Fase "servico": botão ▶ Iniciar/■ Parar de um projeto com "servico:" e a página dele no navegador do espaço.
  // Usa um n8n só do teste (container kc-teste-n8n, porta 5679, volume kc-teste-n8n-data). O n8n de verdade
  // (container n8n, volume n8n_data) não é tocado: só conferido no começo e no fim.
  if (fase === 'servico') {
    const { execFileSync } = require('child_process');
    const dk = (...a) => { try { return execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `ERRO ${String(e.stderr || e.message).trim()}`; } };
    const realAntes = dk('inspect', '-f', '{{.State.Running}} {{.Id}}', 'n8n');
    const C = 'kc-teste-n8n';
    dk('rm', '-f', C);
    fs.writeFileSync(path.join(require('electron').app.getPath('userData'), 'servicos.json'), JSON.stringify({
      'kc-teste-servico': {
        container: C, imagem: 'n8nio/n8n', portas: ['5679:5678'], volumes: ['kc-teste-n8n-data:/home/node/.n8n'],
        env: { WEBHOOK_URL: '{webhook_url}', KC_SEM_CAMPO: '{campo_que_nao_existe}' },
        saude: 'http://localhost:5679/healthz/readiness', abrir: 'http://localhost:5679',
        // Túnel falso (no lugar do ngrok): um node que responde como a API local do ngrok, na porta 4049.
        auxiliares: [{
          nome: 'tunel', comando: 'node',
          args: ['-e', "require('http').createServer((q, s) => s.end(JSON.stringify({ tunnels: [{ public_url: 'https://' + process.argv[1] }] }))).listen(4049)", '{ngrok_dominio}'],
          ativo: { url: 'http://127.0.0.1:4049/api/tunnels', contem: '{ngrok_dominio}' },
        }],
      },
    }));
    const rel = 'Projetos/zz-teste-servico.md';
    const abs = path.join(VAULT, rel);
    fs.writeFileSync(abs, '---\ntipo: projeto\nservico: kc-teste-servico\nwebhook_url: https://kc-teste.example/\nngrok_dominio: kc-teste-tunel.example\n---\n# zz-teste-servico\n');
    const espaco = 'p:zz-teste-servico';
    const servico = `${visivel}.querySelector('.barra .servico')`;
    const estadoNaTela = () => js(`(${servico})?.className || ''`);
    const esperarEstado = async (estado, segundos) => {
      for (let i = 0; i < segundos * 2; i++) { if ((await estadoNaTela()).includes(estado)) return true; await esperar(500); }
      return false;
    };
    try {
      await esperar(2500); // o vigia do vault recarrega a lista de projetos
      checar('projeto com servico: aparece', await abrirProjeto('zz-teste-servico'));
      await esperar(2500);
      checar('botão Iniciar no cabeçalho do espaço', (await js(`(${servico})?.querySelector('.botao-servico')?.textContent || ''`)) === 'Iniciar kc-teste-servico');
      checar('estado parado (container ainda não existe)', await esperarEstado('parado', 15), await js(`(${servico})?.textContent`));

      {
        const n0 = navegadores.get(espaco);
        let q = false;
        for (let i = 0; i < 20 && !q; i++) { await esperar(500); q = Boolean(n0?.quadro); }
        console.log(`[suite] (diagnóstico) espaço recém-aberto, antes do serviço: quadro ${q}, ws ${n0?.ws?.readyState}, naTela ${n0?.naTela}, alvo ${n0?.alvo?.url}`);
      }
      const t0 = Date.now();
      await js(`(${servico}).querySelector('.botao-servico').click()`);
      checar('ao clicar mostra "subindo"', await esperarEstado('subindo', 10), await estadoNaTela());
      const subiu = await esperarEstado('rodando', 240);
      checar('cria o container e espera o healthz', subiu, `${Math.round((Date.now() - t0) / 1000)}s ${await js(`(${servico})?.textContent`)}`);
      const env = dk('inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', C);
      checar('WEBHOOK_URL vem do frontmatter; {campo} vazio tira a variável', env.includes('WEBHOOK_URL=https://kc-teste.example/') && !env.includes('KC_SEM_CAMPO'));
      checar('volume e porta do teste', dk('inspect', '-f', '{{range .Mounts}}{{.Name}}{{end}} {{json .HostConfig.PortBindings}}', C).startsWith('kc-teste-n8n-data {"5678/tcp":[{"HostIp":"","HostPort":"5679"}]}'));
      checar('botão vira Parar', (await js(`(${servico}).querySelector('.botao-servico').textContent`)) === 'Parar kc-teste-servico');
      // Túnel (auxiliar) sobe junto e o canvas anota o processo que abriu
      const processos = () => { try { return JSON.parse(fs.readFileSync(path.join(require('electron').app.getPath('userData'), 'servicos-processos.json'), 'utf8')); } catch { return {}; } };
      const tunelNoAr = () => fetch('http://127.0.0.1:4049/api/tunnels', { signal: AbortSignal.timeout(1500) }).then((r) => r.text()).then((t) => t.includes('kc-teste-tunel.example')).catch(() => false);
      const selo = () => js(`(${servico})?.querySelector('.auxiliar')?.className + ' ' + (${servico})?.querySelector('.auxiliar')?.title`);
      checar('túnel sobe junto com o serviço', await tunelNoAr() && Boolean(processos()[`${espaco}|tunel`]), JSON.stringify(processos()));
      checar('selo do túnel no ar (aberto pelo canvas)', /auxiliar ativo .*aberto pelo canvas/.test(await selo()), await selo());
      checar('bolinha na barra lateral', await js(`Boolean([...document.querySelectorAll('.item-projeto')].find((x) => x.textContent.includes('zz-teste-servico'))?.querySelector('.bolinha-servico.rodando'))`));
      const n = navegadores.get(espaco);
      let aba = false;
      for (let i = 0; i < 40 && !aba; i++) { await esperar(500); aba = /^http:\/\/localhost:5679/.test(n?.abas.get(n?.alvo?.id)?.url || ''); }
      checar('abre o n8n na aba ativa do navegador do espaço', aba, (await abas(espaco)).join(' '));
      let quadro = false;
      for (let i = 0; i < 20 && !quadro; i++) { await esperar(500); quadro = Boolean(n.quadro); }
      checar('a tela do n8n chega ao bloco (transmissão)', quadro && (await js(`${visivel}.querySelector('.bloco.navegador .tela img')?.naturalWidth || 0`)) > 0,
        `quadro no main: ${Boolean(n.quadro)}, ws ${n.ws?.readyState}, alvo ${n.alvo?.url}, página ${JSON.stringify((await n.cdpPedir('Runtime.evaluate', { returnByValue: true, expression: 'JSON.stringify([location.href, document.visibilityState, document.title])' }))?.result?.value)}`);
      await esperar(3000);
      await print('suite-servico-rodando').catch((e) => console.log('[suite] print falhou:', e.message));

      // Arrastar na tela do navegador: o movimento com o botão apertado chega à página como arrasto.
      await n.cdpPedir('Page.navigate', { url: `data:text/html,${encodeURIComponent(`<body style="margin:0"><div id="c" style="position:absolute;left:100px;top:100px;width:120px;height:80px;background:red"></div><script>
        let d = null; window.reg = [];
        c.addEventListener('pointerdown', (e) => { d = { x: e.clientX - c.offsetLeft, y: e.clientY - c.offsetTop }; reg.push('down'); });
        addEventListener('pointermove', (e) => { reg.push('move' + e.buttons); if (d && e.buttons & 1) { c.style.left = (e.clientX - d.x) + 'px'; c.style.top = (e.clientY - d.y) + 'px'; } });
        addEventListener('pointerup', () => { d = null; reg.push('up'); });
      </script>`)}` });
      await esperar(2000);
      const W = n.quadro?.deviceWidth || 1366;
      const H = n.quadro?.deviceHeight || 768;
      // Mesmo cálculo do bloco (img com object-fit: contain), ao contrário: ponto da página -> ponto da tela do canvas.
      const evento = (tipo, px, py, buttons) => js(`(() => {
        const tela = ${visivel}.querySelector('.bloco.navegador .tela'); const img = tela.querySelector('img');
        const r = img.getBoundingClientRect(); const prop = img.naturalWidth / img.naturalHeight;
        let w = r.width, h = r.height; if (w / h > prop) w = h * prop; else h = w / prop;
        const x = r.left + (r.width - w) / 2 + (${px} / ${W}) * w, y = r.top + (r.height - h) / 2 + (${py} / ${H}) * h;
        tela.dispatchEvent(new MouseEvent(${JSON.stringify(tipo)}, { clientX: x, clientY: y, button: 0, buttons: ${buttons}, detail: 1, bubbles: true }));
      })()`);
      // Pela ponte (o que o bloco manda ao main): mesmo arrasto, em frações da página.
      const ponte = (tipo, px, py, botoes) => js(`window.canvas.navMouse(${JSON.stringify(espaco)}, { tipo: ${JSON.stringify(tipo)}, fx: ${px / W}, fy: ${py / H}, botao: ${JSON.stringify(tipo === 'mouseMoved' ? 'none' : 'left')}, botoes: ${botoes}, cliques: ${tipo === 'mouseMoved' ? 0 : 1} })`);
      const nomes = { mousedown: 'mousePressed', mousemove: 'mouseMoved', mouseup: 'mouseReleased' };
      const arrastar = async (via) => {
        await n.cdpPedir('Runtime.evaluate', { expression: "c.style.left = '100px'; c.style.top = '100px'; reg.length = 0" });
        const ev = via === 'tela' ? evento : (tipo, ...resto) => ponte(nomes[tipo], ...resto);
        await ev('mousedown', 160, 140, 1);
        for (let i = 1; i <= 6; i++) { await esperar(60); await ev('mousemove', 160 + i * 40, 140 + i * 20, 1); }
        await esperar(60);
        await ev('mouseup', 400, 260, 0);
        await esperar(800);
        const r = await n.cdpPedir('Runtime.evaluate', { returnByValue: true, expression: 'JSON.stringify({ left: c.offsetLeft, top: c.offsetTop, reg })' });
        return JSON.parse(r?.result?.value || '{}');
      };
      const moveu = (a) => a.left > 250 && a.top > 180 && a.reg?.includes('move1');
      const quadroNaTela = `${await js(`${visivel}.querySelector('.bloco.navegador .tela img')?.naturalWidth || 0`)} (main: quadro ${n.quadro?.deviceWidth}, naTela ${n.naTela}, visivel ${n.visivel}, blocos ${await tiposVisiveis()})`;
      const pelaTela = await arrastar('tela');
      checar('arrastar na tela do bloco do navegador move o elemento', moveu(pelaTela), `img ${quadroNaTela}px ${JSON.stringify(pelaTela).slice(0, 140)}`);
      const pelaPonte = await arrastar('ponte');
      checar('arrasto repassado ao Chrome com o botão apertado', moveu(pelaPonte), JSON.stringify(pelaPonte).slice(0, 140));

      // Arrastar um nó no editor do n8n (o de teste): dono e fluxo criados pela API REST dele, login passado ao Chrome do espaço.
      try {
        const base = 'http://localhost:5679';
        const setup = await fetch(`${base}/rest/owner/setup`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'kc@teste.local', firstName: 'KC', lastName: 'Teste', password: 'KcTeste123!x' }),
        });
        const cookie = (setup.headers.get('set-cookie') || '').match(/n8n-auth=([^;]+)/)?.[1];
        if (!cookie) throw new Error(`setup ${setup.status} ${(await setup.text()).slice(0, 120)}`);
        const wf = await (await fetch(`${base}/rest/workflows`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `n8n-auth=${cookie}` },
          body: JSON.stringify({ name: 'kc arrastar', nodes: [{ id: 'a1', name: 'Gatilho', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [300, 300], parameters: {} }], connections: {}, settings: {}, active: false }),
        })).json();
        const idWf = wf.data?.id || wf.id;
        if (!idWf) throw new Error(`workflow ${JSON.stringify(wf).slice(0, 120)}`);
        // Responde a pesquisa de boas-vindas (senão ela abre por cima do editor).
        await fetch(`${base}/rest/me/survey`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `n8n-auth=${cookie}` }, body: JSON.stringify({ version: 'v4' }) }).catch(() => {});
        await n.cdpPedir('Network.setCookie', { name: 'n8n-auth', value: cookie, url: base });
        await n.cdpPedir('Page.navigate', { url: `${base}/workflow/${idWf}` });
        await esperar(9000);
        // Conta nova: o n8n abre um questionário por cima do editor. Fecha (Esc, e se não sair, tira da página).
        for (const tipo of ['rawKeyDown', 'keyUp']) await n.cdpPedir('Input.dispatchKeyEvent', { type: tipo, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await esperar(1000);
        await n.cdpPedir('Runtime.evaluate', { expression: `document.querySelectorAll('[role=dialog], .el-overlay, [class*="_overlay"]').forEach((d) => {
          let e = d; while (e.parentElement && e.parentElement !== document.body) e = e.parentElement;
          if (!e.querySelector?.('[data-test-id="canvas-node"]')) e.remove();
        })` });
        await esperar(500);
        const caixa = async () => {
          const r2 = await n.cdpPedir('Runtime.evaluate', { returnByValue: true, expression: `(() => { const e = document.querySelector('[data-test-id="canvas-node"]'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()` });
          return r2?.result?.value || null;
        };
        const antes = await caixa();
        if (!antes) throw new Error('nó não encontrado no editor');
        await evento('mousedown', antes.x, antes.y, 1);
        for (let i = 1; i <= 8; i++) { await esperar(60); await evento('mousemove', antes.x + i * 25, antes.y + i * 12, 1); }
        await esperar(60);
        await evento('mouseup', antes.x + 200, antes.y + 96, 0);
        await esperar(1000);
        const depois = await caixa();
        const sob = (await n.cdpPedir('Runtime.evaluate', { returnByValue: true, expression: `(() => { const e = document.elementFromPoint(${antes.x}, ${antes.y}); return e ? e.tagName + '.' + String(e.className?.baseVal ?? e.className).slice(0, 80) + ' / ' + (e.closest('[data-test-id]')?.getAttribute('data-test-id') || '') + ' | modal: ' + Boolean(document.querySelector('.el-overlay:not([style*="display: none"]), [role=dialog]')) : null; })()` }))?.result?.value;
        const foto = await n.cdpPedir('Page.captureScreenshot', { format: 'png' });
        if (foto?.data) fs.writeFileSync(path.join(process.env.KC_TESTE, 'suite-servico-n8n-pagina.png'), Buffer.from(foto.data, 'base64'));
        checar('arrastar um nó no editor do n8n pela tela do bloco', depois && depois.x - antes.x > 120 && depois.y - antes.y > 50, `${JSON.stringify(antes)} -> ${JSON.stringify(depois)} | sob o mouse: ${sob}`);
        await print('suite-servico-n8n-arrastado').catch(() => {});
      } catch (e) {
        checar('arrastar um nó no editor do n8n pela tela do bloco', false, e.message);
      }

      // 🌐 volta para o n8n (a aba ativa agora é outra página)
      await js(`(${servico}).querySelector('.abrir-servico').click()`);
      let voltou = false;
      for (let i = 0; i < 20 && !voltou; i++) { await esperar(500); voltou = /^http:\/\/localhost:5679/.test(n.abas.get(n.alvo?.id)?.url || ''); }
      checar('🌐 abre o n8n de novo no navegador do espaço', voltou, (await abas(espaco)).join(' '));

      // Parar: docker stop (o container continua existindo, com o volume)
      await js('window.confirm = () => true');
      await js(`(${servico}).querySelector('.botao-servico').click()`);
      checar('Parar deixa o estado parado', await esperarEstado('parado', 60), await estadoNaTela());
      checar('container parado, não removido', dk('inspect', '-f', '{{.State.Running}}', C) === 'false');
      checar('Parar fecha o túnel que o canvas abriu', !(await tunelNoAr()) && !processos()[`${espaco}|tunel`], JSON.stringify(processos()));

      // Mudança feita fora do canvas aparece ao voltar ao espaço
      dk('start', C);
      await abrirProjeto('Geral');
      await esperar(1500);
      await abrirProjeto('zz-teste-servico');
      checar('ao focar o espaço, vê o container ligado por fora', await esperarEstado('rodando', 120) || (await estadoNaTela()).includes('subindo'), await estadoNaTela());
      let externo = null;
      try {
        await esperarEstado('rodando', 60);
        await esperar(1000);
        checar('túnel fora do ar aparece em vermelho', /auxiliar fora/.test(await selo()), await selo());
        // Túnel aberto fora do canvas (como o ngrok aberto num terminal comum): o canvas não sobe outro nem fecha esse.
        externo = require('http').createServer((q, r2) => r2.end(JSON.stringify({ tunnels: [{ public_url: 'https://kc-teste-tunel.example' }] }))).listen(4049);
        await esperar(500);
        await js(`window.canvas.servicoAuxiliares(${JSON.stringify(espaco)})`);
        await esperar(1000);
        checar('túnel de fora: não sobe outro', !processos()[`${espaco}|tunel`] && /auxiliar ativo .*fora do canvas/.test(await selo()), `${JSON.stringify(processos())} ${await selo()}`);
        await js(`(${servico}).querySelector('.botao-servico').click()`);
        await esperarEstado('parado', 60);
        checar('Parar não fecha o túnel aberto fora do canvas', await tunelNoAr());
      } finally {
        externo?.close();
      }
      await print('suite-servico-fim').catch((e) => console.log('[suite] print falhou:', e.message));
    } finally {
      fs.rmSync(abs, { force: true });
      try {
        const pid = JSON.parse(fs.readFileSync(path.join(require('electron').app.getPath('userData'), 'servicos-processos.json'), 'utf8'))[`${espaco}|tunel`];
        if (pid) process.kill(pid);
      } catch {}
      dk('rm', '-f', C);
      dk('volume', 'rm', 'kc-teste-n8n-data');
      const realDepois = dk('inspect', '-f', '{{.State.Running}} {{.Id}}', 'n8n');
      checar('n8n de verdade intocado (mesmo container, mesmo estado)', realDepois === realAntes, `${realAntes.slice(0, 20)} -> ${realDepois.slice(0, 20)}`);
    }
  }

  // Retomar a conversa (com o Claude de verdade): r1 conversa e fecha; r2 reabre e confere que é a mesma conversa.
  if (fase === 'r1' || fase === 'r2') {
    let t;
    for (let i = 0; i < 60 && !t?.sessao; i++) { t = [...terminais.values()][0]; await esperar(1000); }
    checar('claude pronto no terminal', Boolean(t?.sessao));
    if (t?.sessao && fase === 'r1') {
      await esperar(3000);
      // Pelo chat, com o Claude de verdade: duas linhas numa mensagem só, a resposta e um arquivo mostrado por ela.
      const idT = [...terminais].find(([, x]) => x === t)[0];
      const foto = path.join(require('os').tmpdir(), 'kc-teste-foto-v1.png');
      fs.copyFileSync(path.join(__dirname, 'icone.png'), foto);
      const r = await js(`window.canvas.conversaEnviar(${JSON.stringify(idT)}, ${JSON.stringify(`Teste do canvas: memorize a palavra abacaxi-kc.\nMostre o arquivo ${foto} com a ferramenta canvas_mostrar, sem fazer mais nada, e responda apenas: feito-kc`)})`);
      checar('chat envia para o claude', Boolean(r?.ok), JSON.stringify(r));
      for (let i = 0; i < 60 && t.sessao.status !== 'busy'; i++) await esperar(500);
      for (let i = 0; i < 120 && t.sessao.status !== 'idle'; i++) await esperar(1000);
      fs.writeFileSync(path.join(require('os').tmpdir(), 'kc-teste-sessao.txt'), t.sessao.sessionId);
      await esperar(2500); // layout gravado com o sessionId
      const falas = String(await js(`${visivel}.querySelector('.falas')?.innerText || ''`));
      checar('mensagem de duas linhas chega inteira e uma vez só', (falas.match(/abacaxi-kc/g) || []).length === 1, falas.slice(-500));
      checar('resposta do claude aparece no chat', String(await js(`[...${visivel}.querySelectorAll('.fala.kat')].pop()?.innerText || ''`)).includes('feito-kc'));
      checar('canvas_mostrar põe a imagem no espaço, ligada à sessão', await js(`Boolean(${visivel}.querySelector('.bloco.midia img'))`));
      await print('r1-chat-real');
      await clicar('.cabecalho .link', 'Ver terminal');
      checar('sessão anotada', Boolean(t.sessao.sessionId), t.sessao.sessionId);
      // Custo e tokens chegam da barra de status (status.js) e aparecem no bloco
      for (let i = 0; i < 15 && !t.uso?.custo; i++) await esperar(1000);
      const noBloco = String(await js(`${visivel}.querySelector('.react-flow__node-terminal .cabecalho .uso')?.textContent || ''`));
      checar('custo e contexto da sessão no bloco', t.uso?.custo > 0 && /\$\d/.test(noBloco) && noBloco.includes('ctx'), `${JSON.stringify(t.uso)} | ${noBloco}`);
      const naBarra = String(await js(`document.querySelector('.item-projeto.ativo .custo-projeto')?.textContent || ''`));
      checar('custo total do projeto na barra', /\$\d/.test(naBarra), naBarra);
    }
    if (t?.sessao && fase === 'r2') {
      await esperar(5000);
      const antes = fs.readFileSync(path.join(require('os').tmpdir(), 'kc-teste-sessao.txt'), 'utf8');
      const tela = String(await js(`${visivel}.querySelector('.react-flow__node-terminal .xterm-rows')?.textContent || ''`));
      checar('terminal reabriu com a conversa anterior', tela.includes('abacaxi-kc'));
      checar('mesma conversa (sessionId)', t.sessao.sessionId === antes, `${antes} -> ${t.sessao.sessionId}`);
      await print('suite-r2-retomada');
    }
  }

  if (fase === 'celular') {
    // Resposta pelo celular: um menu de permissão falso (mesmo formato do Claude Code) num PowerShell do
    // canvas; a API e as ferramentas da Katarina (canvas_sessoes/canvas_responder) apertam a opção certa.
    const { pathToFileURL } = require('url');
    const arquivoApi = path.join(require('os').tmpdir(), 'katarina-canvas-teste-api.json');
    const chamar = async (rota, corpo) => {
      const api = JSON.parse(fs.readFileSync(arquivoApi, 'utf8'));
      const r = await fetch(`http://127.0.0.1:${api.porta}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Katarina-Token': api.token }, body: JSON.stringify(corpo) });
      return { status: r.status, ...(await r.json()) };
    };
    await abrirProjeto('Geral');
    await esperar(2500);
    const [idTerm] = await terminaisVisiveis();
    const t = terminais.get(idTerm);
    const codigo = idTerm.slice(-4);
    const menu = (n) => t.proc.write(`cls; Write-Host 'Bash command'; Write-Host '  git push origin main'; Write-Host 'Do you want to proceed?'; Write-Host '> 1. Yes'; Write-Host "  2. Yes, and don't ask again for git push commands"; Write-Host '  3. No, and tell Claude what to do differently (esc)'; $k=[Console]::ReadKey($true); cls; Write-Host "ESCOLHEU${n}=$($k.KeyChar)"\r`);
    const tela = async () => String((await chamar('/sessoes', { todas: true })).sessoes.find((x) => x.sessao === codigo)?.tela || '');

    menu('A');
    await esperar(2500);
    const lista = await chamar('/sessoes', { todas: true });
    const s1 = lista.sessoes.find((x) => x.sessao === codigo);
    checar('/sessoes acha o menu de permissão', s1?.menu?.length === 3 && s1.menu[0].startsWith('1. Yes'), JSON.stringify(s1?.menu));

    let r = await chamar('/responder', { sessao: codigo, resposta: 'permitir' });
    checar('permitir aperta a opção 1', r.ok && (await tela()).includes('ESCOLHEUA=1'), JSON.stringify(r).slice(0, 200));
    menu('B');
    await esperar(2500);
    r = await chamar('/responder', { sessao: codigo, resposta: 'permitir sempre' });
    checar('permitir sempre aperta a opção 2', r.ok && (await tela()).includes('ESCOLHEUB=2'), JSON.stringify(r).slice(0, 200));
    menu('C');
    await esperar(2500);
    r = await chamar('/responder', { sessao: codigo, resposta: 'negar' });
    checar('negar aperta a opção 3', r.ok && (await tela()).includes('ESCOLHEUC=3'), JSON.stringify(r).slice(0, 200));

    r = await chamar('/responder', { sessao: codigo, resposta: 'permitir' });
    checar('sem menu na tela, permitir é recusado', r.status === 400 && /não está num menu/.test(r.erro), r.erro);
    r = await chamar('/responder', { sessao: 'zzzz', resposta: 'permitir' });
    checar('código desconhecido é recusado', r.status === 400 && /não encontrada/.test(r.erro), r.erro);
    r = await chamar('/responder', { sessao: codigo, resposta: 'texto', texto: "Write-Host ('kc' + '-texto-ok')" });
    await esperar(1500);
    checar('texto livre é digitado com Enter', r.ok && (await tela()).includes('kc-texto-ok'), JSON.stringify(r).slice(0, 200));

    // As ferramentas da Katarina, pelo mesmo caminho que a sessão do Telegram usa
    process.env.KATARINA_CANVAS_API = arquivoApi;
    const pastaFerr = 'C:\\Users\\User\\Katarina\\ferramentas';
    const sessoesF = (await import(pathToFileURL(path.join(pastaFerr, 'canvas_sessoes', 'index.mjs')).href)).default;
    const responderF = (await import(pathToFileURL(path.join(pastaFerr, 'canvas_responder', 'index.mjs')).href)).default;
    menu('D');
    await esperar(2500);
    const textoSessoes = await sessoesF({ todas: true }, { pasta: path.join(pastaFerr, 'canvas_sessoes') });
    checar('ferramenta canvas_sessoes mostra código e menu', textoSessoes.includes(`Sessão ${codigo}`) && textoSessoes.includes('Menu: 1. Yes'), textoSessoes.slice(0, 160));
    const textoResp = await responderF({ sessao: codigo, resposta: 'permitir' }, { pasta: path.join(pastaFerr, 'canvas_responder') });
    checar('ferramenta canvas_responder aperta a opção', textoResp.includes('1. Yes') && (await tela()).includes('ESCOLHEUD=1'), textoResp.slice(0, 160));

    // Aviso no Telegram (KC_TELEGRAM_MS curto): traz o código, o comando pedido e como responder
    menu('E');
    await esperar(2500);
    janela.blur();
    t.sessao ||= { sessionId: 'teste-celular' };
    c.receberEvento({ sessionId: t.sessao.sessionId, notificacao: 'permission_prompt', mensagem: 'Claude needs your permission to use Bash' });
    await esperar(Number(process.env.KC_TELEGRAM_MS || 3000) + 2500);
    const aviso = [...c.avisosDeTeste].reverse().find((a) => a.canal === 'telegram')?.texto || '';
    checar('aviso do Telegram com código, comando e instruções', aviso.includes(`\`${codigo}\``) && aviso.includes('git push origin main') && aviso.includes('permitir sempre'), aviso);
    await chamar('/responder', { sessao: codigo, resposta: 'negar' });

    // Pedido que se resolve sem o usuário (caso real de 31/12): sessão de mentira com transcrição temporária
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-teste-perm-'));
    const base = path.join(dir, '00000000-0000-4000-8000-0000000000cc');
    fs.mkdirSync(path.join(base, 'subagents'), { recursive: true });
    fs.writeFileSync(`${base}.jsonl`, '');
    t.simulada = true; t.pastaSessao = base; t.principal = null;
    t.sessao = { sessionId: path.basename(base), nome: 'teste', status: 'busy', cwd: dir };
    const usar = (id, arq = base) => fs.appendFileSync(`${arq}.jsonl`, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'x' } }] } })}\n`);
    const resultado = (id, arq = base) => fs.appendFileSync(`${arq}.jsonl`, `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'denied by a built-in check' }] } })}\n`);
    const evento = (notificacao) => c.receberEvento({ sessionId: t.sessao.sessionId, notificacao, mensagem: notificacao === 'permission_prompt' ? 'Claude needs your permission' : 'Claude is waiting for your input' });
    const avisos = () => c.avisosDeTeste.filter((a) => a.canal === 'telegram').length;
    const ESPERA = Number(process.env.KC_TELEGRAM_MS || 3000);
    const limpar = async () => { t.proc.write('cls\r'); await esperar(800); definirAviso(idTerm, null); };
    await esperar(1500);

    // 1. Negado pela trava, com outras coisas terminando em paralelo e o idle_prompt no meio; o menu nunca foi lido
    await limpar();
    const sub = path.join(base, 'subagents', 'agent-p1');
    usar('perm'); usar('paralela'); usar('do-sub', sub);
    let n = avisos();
    janela.blur();
    evento('permission_prompt');
    await esperar(400);
    checar('pedido de permissão marca a sessão', t.aviso?.tipo === 'permissao');
    resultado('paralela'); resultado('do-sub', sub); usar('outra'); resultado('outra');
    evento('idle_prompt');
    await esperar(1800);
    checar('outra ferramenta, subagente e idle_prompt não cancelam o pedido', t.aviso?.tipo === 'permissao', JSON.stringify(t.aviso));
    resultado('perm');
    await esperar(ESPERA + 2500);
    checar('negado sem o usuário: some o "precisa de você"', t.aviso?.tipo !== 'permissao', JSON.stringify(t.aviso));
    checar('e o aviso no Telegram não sai', avisos() === n, `${n} -> ${avisos()}`);

    // 2. Continua aberto: menu na tela, idle_prompt e paralela terminando; o aviso sai
    await limpar();
    menu('F');
    await esperar(1800);
    usar('perm2'); usar('paralela2');
    n = avisos();
    evento('permission_prompt');
    await esperar(300);
    resultado('paralela2');
    evento('idle_prompt');
    await esperar(ESPERA + 2500);
    checar('permissão ainda aberta: continua esperando e avisa', t.aviso?.tipo === 'permissao' && avisos() === n + 1, `${JSON.stringify(t.aviso)} ${n} -> ${avisos()}`);
    // 3. O menu some da tela sem passar pelo canvas (a transcrição ainda não disse nada)
    t.proc.write('3');
    await esperar(6500);
    checar('menu que some da tela também limpa', t.aviso?.tipo !== 'permissao', JSON.stringify(t.aviso));
    checar('sessão trabalhando não vira "sua vez"', !t.aviso, JSON.stringify(t.aviso));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fase === 'historico') {
    // Abas Histórico e Custo da barra lateral. Só lê o vault (Sessões/) e as transcrições: não grava nada lá.
    const titulos = () => js(`[...document.querySelectorAll('.titulo-historico')].map((x) => x.textContent)`);
    const sessoes = fs.readdirSync(path.join(VAULT, 'Sessões')).filter((f) => f.endsWith('.md')).sort();
    const tituloDe = (arquivo) => (fs.readFileSync(path.join(VAULT, 'Sessões', arquivo), 'utf8').match(/^# (.+)$/m) || [])[1]?.trim();
    const daSessao = (trecho) => sessoes.map(tituloDe).find((t) => t && t.includes(trecho));

    await abrirProjeto('Geral');
    await esperar(800);
    checar('aba Histórico existe', await abaLateral('Histórico'));
    await esperar(1500);
    const geral = await titulos();
    checar('Geral lista as conversas, a mais recente primeiro', geral.length > 0 && geral[0] === tituloDe(sessoes[sessoes.length - 1]), `${geral.length} itens; primeiro: ${geral[0]}`);
    checar('item tem data e resumo', await js(`Boolean(document.querySelector('.item-historico .meta')?.textContent.match(/\\d\\d\\/\\d\\d/)) && Boolean(document.querySelector('.resumo-historico'))`));
    await print('historico-1-geral');

    // Projetos reais do vault: cada um só com as conversas dele.
    const casos = [
      ['n8n', 'Bot Telegram no n8n', 'GarimpaTech: Awin'],
      ['GarimpaTech', 'GarimpaTech: Awin', 'Bot Telegram no n8n'],
      ['Katarina Canvas', 'Katarina Canvas: abas', 'GarimpaTech: Awin'],
    ];
    for (const [projeto, tem, naoTem] of casos) {
      const esperado = daSessao(tem);
      const proibido = daSessao(naoTem);
      if (!esperado || !(await abrirProjeto(projeto))) { console.log(`[suite] (pulado: ${projeto} ou a sessão "${tem}" não existe neste vault)`); continue; }
      await esperar(1200);
      await abaLateral('Histórico');
      await esperar(1500);
      const lista = await titulos();
      checar(`${projeto}: tem "${tem}" e não tem "${naoTem}"`, lista.includes(esperado) && !lista.includes(proibido), lista.slice(0, 6).join(' | '));
    }
    checar('Katarina não leva as conversas do Katarina Canvas', await (async () => {
      // Nome exato: "Katarina" também está em "Katarina Canvas".
      if (!(await js(`(() => { const b = [...document.querySelectorAll('.item-projeto')].find((x) => x.querySelector('.nome')?.textContent === 'Katarina'); if (b) b.click(); return Boolean(b); })()`))) return true;
      await esperar(1200);
      await abaLateral('Histórico');
      await esperar(1500);
      return !(await titulos()).includes(daSessao('Katarina Canvas: abas'));
    })());

    const antes = (await tiposVisiveis()).split(',').filter((t) => t === 'nota').length;
    await js(`document.querySelector('.abrir-historico')?.click()`);
    await esperar(1500);
    checar('clicar na conversa abre a nota no canvas', (await tiposVisiveis()).split(',').filter((t) => t === 'nota').length === antes + 1, await tiposVisiveis());
    checar('conversa tem o botão Retomar', await js(`Boolean(document.querySelector('.retomar-historico'))`));
    await print('historico-2-projeto');

    checar('aba Custo existe', await abaLateral('Custo'));
    let pronto = false;
    for (let i = 0; i < 60 && !pronto; i++) { await esperar(1000); pronto = await js(`Boolean(document.querySelector('.valor-custo') || document.querySelector('.conteudo-lateral .erro'))`); }
    const erro = await js(`document.querySelector('.conteudo-lateral .erro')?.textContent || ''`);
    checar('Custo calcula sem erro', pronto && !erro, erro);
    const barras = () => js(`document.querySelectorAll('.coluna-dia').length`);
    await clicar('.periodos button', '30 dias');
    await esperar(400);
    checar('30 dias = 30 colunas', (await barras()) === 30, String(await barras()));
    checar('total em dólar e lista por projeto', await js(`/^\\$\\d+\\.\\d\\d$/.test(document.querySelector('.valor-custo')?.textContent || '') && document.querySelectorAll('.linha-custo-projeto').length > 0`));
    await clicar('.periodos button', '7 dias');
    await esperar(400);
    checar('7 dias = 7 colunas', (await barras()) === 7, String(await barras()));
    const nProjetos = await js(`document.querySelectorAll('.linha-custo-projeto').length`);
    const somaProjetos = await js(`[...document.querySelectorAll('.linha-custo-projeto .valor')].reduce((s, x) => s + Number(x.textContent.slice(1)), 0)`);
    const total = await js(`Number(document.querySelector('.valor-custo').textContent.slice(1))`);
    checar('soma dos projetos bate com o total (arredondamento)', Math.abs(somaProjetos - total) <= 0.01 * nProjetos + 0.01, `${somaProjetos.toFixed(2)} vs ${total}`);
    await print('historico-3-custo');
    await clicar('.periodos button', '30 dias');
  }

  if (fase === 'projetos') {
    // Nota com "Projeto: [[Outro - parte]]" entra no projeto Outro, em vez de virar um projeto novo na barra.
    const parte = path.join(VAULT, 'Projetos', 'zz serie kc - plano.md');
    fs.writeFileSync(parte, '---\ntipo: projeto\n---\nProjeto: [[Historinhas animadas - RETOMADA]]\n');
    try {
      const lista = await js('window.canvas.projetosListar()');
      checar('série de um projeto não vira outro projeto', !lista.some((p) => p.nome === 'zz serie kc') && lista.find((p) => p.nome === 'Historinhas animadas')?.notas.includes('Projetos/zz serie kc - plano.md'), lista.map((p) => p.nome).join(' | '));
    } finally {
      fs.unlinkSync(parte);
    }
    // Projeto novo pelo formulário, remover do canvas (a nota fica no vault) e restaurar.
    // No fim apaga só a nota que o próprio teste criou.
    const nome = 'zz Projeto KC';
    const nota = path.join(VAULT, 'Projetos', `${nome}.md`);
    try { fs.unlinkSync(nota); } catch {}
    const pasta = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-projeto-'));
    const preencher = (campo, valor) => js(`(() => { const i = document.querySelector('.formulario input[name=${campo}]'); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(valor)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const enviarForm = () => js(`(() => { const f = document.querySelector('.formulario'); if (f) f.requestSubmit(); return Boolean(f); })()`);
    const temForm = () => js(`Boolean(document.querySelector('.formulario'))`);
    const erroForm = async () => String(await js(`document.querySelector('.erro-formulario')?.textContent || ''`));
    const nomes = async () => (await js(`[...document.querySelectorAll('.item-projeto .nome')].map((x) => x.textContent)`)) || [];
    const nomeEspaco = () => js(`${visivel}?.querySelector('.nome-espaco')?.textContent || ''`);

    await abaLateral('Projetos');
    await esperar(300);
    checar('+ Novo projeto abre o formulário', (await clicar('.botao-novo-projeto', 'Novo projeto')) && (await esperar(300), await temForm()));
    await preencher('nome', nome);
    await preencher('pasta', 'C:\\pasta-que-nao-existe-kc');
    await enviarForm();
    await esperar(800);
    const erro1 = await erroForm();
    checar('pasta inexistente dá erro e não cria a nota', erro1.includes('Pasta não encontrada') && !fs.existsSync(nota), erro1);

    await preencher('pasta', pasta);
    await enviarForm();
    await esperar(2500);
    const texto = fs.existsSync(nota) ? fs.readFileSync(nota, 'utf8') : '';
    checar('nota criada em Projetos/ com pasta e tag', texto.includes('tipo: projeto') && texto.includes(`pasta: ${pasta}`) && texto.includes('tag: zzprojetokc'), texto.slice(0, 160));
    checar('formulário fecha depois de criar', !(await temForm()));
    checar('projeto novo na lista', (await nomes()).includes(nome));
    checar('espaço do projeto novo abre', (await nomeEspaco()) === nome, await nomeEspaco());
    await print('projetos-1-criado');

    await clicar('.botao-novo-projeto', 'Novo projeto');
    await esperar(300);
    await preencher('nome', nome.toUpperCase());
    await enviarForm();
    await esperar(800);
    const erro2 = await erroForm();
    checar('nome repetido dá erro', erro2.includes('Já existe'), erro2);
    await print('projetos-2-formulario');
    await clicar('.formulario button', 'Cancelar');
    await esperar(300);
    checar('Cancelar fecha o formulário', !(await temForm()));

    await js('window.confirm = () => true'); // o remover pergunta antes
    // Menu ☰: abre, fecha com Esc e com clique fora, e mostra "Fechar projeto" só para projeto aberto
    const linha = `[...document.querySelectorAll('.linha-projeto')].find((x) => x.querySelector('.nome')?.textContent === ${JSON.stringify(nome)})`;
    await abrirProjeto('Geral');
    await esperar(800);
    await opcaoDoMenu(nome, 'Fechar projeto');
    await esperar(1000);
    await js(`${linha}?.querySelector('.menu-projeto')?.click()`);
    await esperar(300);
    const opcoes = await js(`[...(${linha}?.querySelectorAll('.opcoes-projeto button') || [])].map((b) => b.firstChild.textContent)`);
    checar('menu ☰ de projeto fechado: sem "Fechar projeto"', JSON.stringify(opcoes) === JSON.stringify(['Abrir nota no Obsidian', 'Remover do canvas']), JSON.stringify(opcoes));
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await esperar(300);
    checar('Esc fecha o menu', !(await js(`Boolean(document.querySelector('.opcoes-projeto'))`)));
    await abrirProjeto(nome);
    await esperar(1500);
    await js(`${linha}?.querySelector('.menu-projeto')?.click()`);
    await esperar(300);
    const opcoesAberto = await js(`[...(${linha}?.querySelectorAll('.opcoes-projeto button') || [])].map((b) => b.firstChild.textContent)`);
    checar('menu ☰ de projeto aberto: com "Fechar projeto"', JSON.stringify(opcoesAberto) === JSON.stringify(['Fechar projeto', 'Abrir nota no Obsidian', 'Remover do canvas']), JSON.stringify(opcoesAberto));
    // Inteiro dentro da barra lateral, em janela larga e estreita, e com o projeto no fim da lista.
    const cabeNaBarra = () => js(`(() => { const m = document.querySelector('.opcoes-projeto')?.getBoundingClientRect(); const l = document.querySelector('.conteudo-lateral').getBoundingClientRect(); return JSON.stringify(m ? { ok: m.left >= l.left && m.right <= l.right && m.top >= l.top - 1 && m.bottom <= l.bottom + 1 && m.width > 180, menu: [m.left, m.right, m.top, m.bottom].map(Math.round), barra: [l.left, l.right, l.top, l.bottom].map(Math.round) } : { ok: false }); })()`);
    const tamanhoAntes = janela.getSize();
    for (const [w, h] of [[1920, 1040], [1100, 760], [1100, 420]]) {
      janela.setSize(w, h);
      await esperar(500);
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await esperar(200);
      await js(`${linha}?.querySelector('.menu-projeto')?.click()`);
      await esperar(300);
      const caixa = JSON.parse(await cabeNaBarra());
      checar(`menu do projeto inteiro dentro da barra lateral (${w}x${h})`, caixa.ok, JSON.stringify(caixa));
      if (h === 1040) await print('projetos-menu-largo');
    }
    janela.setSize(...tamanhoAntes);
    await esperar(400);
    await print('projetos-menu');
    await js(`document.querySelector('.area')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await esperar(300);
    checar('clique fora fecha o menu', !(await js(`Boolean(document.querySelector('.opcoes-projeto'))`)));
    const achou = await opcaoDoMenu(nome, 'Remover do canvas');
    await esperar(1500);
    checar('remover tira o projeto da lista', achou && !(await nomes()).includes(nome));
    checar('a nota continua no vault', fs.existsSync(nota));
    checar('espaço volta para o Geral', (await nomeEspaco()) === 'Geral', await nomeEspaco());
    const removidos = await js(`(() => { const d = document.querySelector('.removidos'); if (d) d.open = true; return [...document.querySelectorAll('.item-removido span')].map((x) => x.textContent); })()`);
    checar('aparece em Removidos', (removidos || []).includes(nome), JSON.stringify(removidos));
    await esperar(300);
    await print('projetos-3-removido');

    await js(`[...document.querySelectorAll('.item-removido')].find((x) => x.querySelector('span')?.textContent === ${JSON.stringify(nome)})?.querySelector('button')?.click()`);
    await esperar(1500);
    checar('restaurar devolve o projeto à lista', (await nomes()).includes(nome));

    fs.unlinkSync(nota);
    fs.rmSync(pasta, { recursive: true, force: true });
    await esperar(2500);
    checar('nota do teste apagada some da lista', !(await nomes()).includes(nome));
  }

  if (fase === 'v3') {
    // Reforma v3: chat lido da transcrição, vídeo que aparece sozinho, comentário, aprovação, versões e arrumação.
    // Sem Claude: a sessão é de mentira (uma transcrição temporária) e o que o chat envia cai num PowerShell.
    const { execFileSync } = require('child_process');
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-teste-v3-'));
    const video = (nome, cor) => {
      const p = path.join(dir, nome);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=360x640:d=8:r=24,drawbox=c=${cor}:t=40`, '-pix_fmt', 'yuv420p', p]);
      return p;
    };
    const v1 = video('cena-v1.mp4', 'red');
    await abrirProjeto('Geral');
    await esperar(2500);
    const [idT] = await terminaisVisiveis();
    const t = terminais.get(idT);
    const base = path.join(dir, '00000000-0000-4000-8000-000000000000');
    let n = 0;
    const linha = (o) => fs.appendFileSync(`${base}.jsonl`, `${JSON.stringify({ uuid: `u${n++}`, timestamp: new Date().toISOString(), ...o })}\n`);
    const kat = (...content) => linha({ type: 'assistant', message: { content } });
    linha({ type: 'user', message: { content: 'mensagem antiga' } });
    kat({ type: 'text', text: 'Resposta **antiga**.\n\n1. um\n2. dois\n\n- ponto' }, { type: 'tool_use', id: 'x', name: 'Bash', input: { description: 'Rodou um teste' } });
    const sessao = (status) => { t.sessao = { sessionId: path.basename(base), nome: 'teste', status, cwd: dir }; janela.webContents.send('sessao:status', idT, t.sessao); };
    t.simulada = true;
    t.pastaSessao = base;
    sessao('idle');
    await esperar(2500);
    const conversa = () => js(`${visivel}.querySelector('.falas')?.innerText || ''`);
    const h = await conversa();
    checar('chat mostra o histórico', h.includes('mensagem antiga') && h.includes('Resposta antiga.') && h.includes('Rodou um teste'), h.slice(0, 120));
    checar('markdown vira negrito', await js(`${visivel}.querySelector('.fala.kat strong')?.textContent === 'antiga'`));
    checar('listas mostram número e marcador', await js(`(() => { const f = ${visivel}.querySelector('.fala.kat'); return [getComputedStyle(f.querySelector('ol li')).listStyleType, getComputedStyle(f.querySelector('ul li')).listStyleType].join() === 'decimal,disc'; })()`));
    checar('terminal escondido, com largura de verdade', await js(`(() => { const e = ${visivel}.querySelector('.corpo-terminal'); return getComputedStyle(e).visibility === 'hidden' && e.offsetWidth >= 800; })()`));
    kat({ type: 'text', text: '<img src=x onerror="window.__xss=1"> ok' });
    linha({ type: 'user', isMeta: true, message: { content: '<channel source="plugin:telegram:telegram" chat_id="1">\noi do celular\n</channel>' } });
    kat({ type: 'text', text: `Pronto: \`${v1}\`` });
    await esperar(3500);
    const h2 = await conversa();
    checar('mensagem do Telegram aparece no chat', h2.includes('oi do celular') && h2.includes('pelo Telegram'));
    checar('HTML da conversa não executa', !(await js('window.__xss')));
    const bloco = `${visivel}.querySelector('.bloco.midia')`;
    checar('vídeo citado aparece sozinho no canvas', await js(`Boolean(${bloco})`));
    checar('vídeo carrega', (await js(`${bloco}.querySelector('video').duration`)) === 8, String(await js(`${bloco}.querySelector('video')?.duration`)));
    checar('olho espera e lista o vídeo', (await js(`${visivel}.querySelector('.bloco-olho').innerText`)).includes('cena'), await js(`${visivel}.querySelector('.bloco-olho').innerText`));
    checar('barra lateral conta o vídeo', (await js(`document.querySelector('.topo-lateral .selo-espera')?.textContent || ''`)).includes('1'));
    const sobrepostos = () => js(`(() => { const r = [...${visivel}.querySelectorAll('.react-flow__node')].map((e) => [e.dataset.id, e.getBoundingClientRect()]); const s = []; r.forEach(([a, x], i) => r.slice(i + 1).forEach(([b, y]) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) s.push(a + '/' + b); })); return s.join(' '); })()`);
    checar('nenhum bloco em cima do outro', (await sobrepostos()) === '', await sobrepostos());

    // Pular no vídeo e comentar: marca, quadro salvo e texto enviado à sessão
    await js(`(() => { ${bloco}.querySelector('video').currentTime = 3; })()`);
    await esperar(700);
    checar('pula para o segundo certo', Math.abs((await js(`${bloco}.querySelector('video').currentTime`)) - 3) < 0.05);
    const digitar = (sel, texto, tag = 'HTMLInputElement') => js(`(() => { const e = ${visivel}.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(${tag}.prototype, 'value').set.call(e, ${JSON.stringify(texto)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await clicar('.acoes-midia button', 'Comentar');
    await esperar(300);
    await digitar('.comentar input', 'mao torta');
    await clicar('.comentar button', 'Marcar');
    await esperar(1200);
    checar('comentário fica no segundo', (await js(`${bloco}.querySelector('.notas-midia').innerText`)).includes('0:03'));
    const quadros = path.join(require('electron').app.getPath('userData'), 'quadros');
    checar('quadro do vídeo salvo em arquivo', fs.existsSync(quadros) && fs.readdirSync(quadros).some((f) => f.includes('0m03s') && fs.statSync(path.join(quadros, f)).size > 3000));
    const escritos = [];
    const original = t.proc.write.bind(t.proc);
    t.proc.write = (d) => { escritos.push(d); };
    await clicar('.acoes-midia button', 'Pedir 1 mudança');
    await esperar(1800);
    checar('pedido de mudança vai para a sessão, com tempo e quadro', /Mudanças em cena-v1\.mp4[\s\S]*0:03: mao torta \(quadro: .*\.jpg\)/.test(escritos.join('')) && escritos[escritos.length - 1] === '\r', JSON.stringify(escritos).slice(0, 220));
    checar('vídeo sai da fila', !(await js(`${visivel}.querySelector('.bloco-olho').innerText`)).includes('para aprovar'));

    // Versão nova: mesmo bloco, comparação e aprovação; citar de novo não reabre
    const v2 = video('cena-v2.mp4', 'blue');
    kat({ type: 'tool_use', id: 'tg', name: 'mcp__plugin_telegram_telegram__reply', input: { text: 'v2 pronta', files: [v2] } });
    await esperar(3000);
    checar('v2 entra no mesmo bloco', (await js(`${visivel}.querySelectorAll('.bloco.midia').length`)) === 1 && (await js(`${bloco}.querySelector('.versoes .ativa').textContent`)) === 'v2');
    await clicar('.acoes-midia button', 'Comparar');
    await esperar(1800);
    checar('compara v1 e v2 lado a lado', (await js(`${bloco}.querySelectorAll('video').length`)) === 2);
    await js(`${bloco}.querySelector('.lado-palco:last-child video').play()`);
    await esperar(1500);
    checar('as duas tocam juntas', await js(`(() => { const [a, b] = ${bloco}.querySelectorAll('video'); const ok = !a.paused && !b.paused && Math.abs(a.currentTime - b.currentTime) < 0.3; b.pause(); return ok; })()`));
    checar('comparando, nada se sobrepõe', (await sobrepostos()) === '', await sobrepostos());
    await print('v3-comparar');
    escritos.length = 0;
    await clicar('.acoes-midia button', 'Aprovar');
    await esperar(1500);
    checar('aprovar avisa a sessão', /^Aprovado: cena-v2\.mp4/.test(escritos.join('')), JSON.stringify(escritos).slice(0, 160));
    kat({ type: 'text', text: `Registrei a aprovação de ${v2}` });
    await esperar(2500);
    checar('citar vídeo aprovado não pede aprovação de novo', await js(`${bloco}.classList.contains('aprovado')`));

    // Chat: enviar, proteção de menu e pergunta
    escritos.length = 0;
    await digitar('.escrever textarea', 'ola katarina', 'HTMLTextAreaElement');
    await js(`${visivel}.querySelector('.escrever textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await esperar(1200);
    checar('Enter envia a mensagem', escritos.join('') === 'ola katarina\r', JSON.stringify(escritos));
    checar('mensagem aparece na hora', (await conversa()).includes('ola katarina'));
    linha({ type: 'user', message: { content: 'ola katarina' } });
    await esperar(2000);
    checar('e não repete quando a transcrição confirma', (await conversa()).split('ola katarina').length === 2);
    // Imagem colada no chat: miniatura no campo, caminho para a sessão e miniatura na mensagem
    escritos.length = 0;
    const campoChat = `${visivel}.querySelector('.escrever textarea')`;
    await js(`(async () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d'); x.fillStyle = '#c2305a'; x.fillRect(0, 0, 320, 180); const b = await new Promise((ok) => c.toBlob(ok, 'image/png')); const dt = new DataTransfer(); dt.items.add(new File([b], 'image.png', { type: 'image/png' })); ${campoChat}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
    await esperar(900);
    checar('colar imagem no chat mostra a miniatura, sem caminho no texto', (await js(`${visivel}.querySelectorAll('.conversa .anexo img').length`)) === 1 && (await js(`${campoChat}.value`)) === '');
    await digitar('.escrever textarea', 'veja o print', 'HTMLTextAreaElement');
    await print('v3-imagem-colada');
    await js(`${campoChat}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await esperar(1500);
    const enviado = escritos.join('');
    checar('a sessão recebe o texto e o caminho da imagem', /^veja o print "[A-Z]:\\[^"]+\.png"\r$/i.test(enviado), JSON.stringify(enviado));
    const imagemNaFala = () => js(`(() => { const f = [...${visivel}.querySelectorAll('.fala.eu')].filter((x) => x.textContent.includes('veja o print')); return f.length === 1 && f[0].querySelector('.texto-fala').textContent === 'veja o print' && f[0].querySelector('.miniatura img')?.naturalWidth === 320; })()`);
    checar('a mensagem mostra a imagem, não o caminho', await imagemNaFala());
    linha({ type: 'user', message: { content: enviado.trim() } });
    await esperar(2000);
    checar('e não repete quando a transcrição confirma a imagem', await imagemNaFala());
    checar('o campo fica limpo depois do envio', (await js(`${visivel}.querySelectorAll('.conversa .anexo').length`)) === 0);
    kat({ type: 'tool_use', id: 'perg', name: 'AskUserQuestion', input: { questions: [{ question: 'Qual cor?', options: [{ label: 'Azul' }] }] } });
    await esperar(1800);
    checar('com pergunta aberta, o chat não escreve no menu', Boolean((await js(`window.canvas.conversaEnviar(${JSON.stringify(idT)}, 'x')`))?.erro));
    linha({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'perg', content: 'Azul' }] } });
    await esperar(1500);
    checar('depois de respondida, volta a enviar', Boolean((await js(`window.canvas.conversaEnviar(${JSON.stringify(idT)}, 'y')`))?.ok));
    checar('arquivo fora da lista não é servido', (await js(`fetch('kc-midia://arquivo/' + btoa('C:\\\\Windows\\\\win.ini')).then((r) => r.status).catch(() => 403)`)) === 403);

    // Permissão pelo chat (menu falso, mesmo formato do Claude Code)
    t.proc.write = original;
    original(`cls; Write-Host 'Bash command'; Write-Host '  git push'; Write-Host '> 1. Yes'; Write-Host "  2. Yes, and don't ask again"; Write-Host '  3. No'; $k=[Console]::ReadKey($true); cls; Write-Host "ESCOLHEU=$($k.KeyChar)"\r`);
    await esperar(2500);
    definirAviso(idT, { tipo: 'permissao', mensagem: 'teste' });
    await esperar(1800);
    checar('permissão aparece no chat', (await js(`${visivel}.querySelector('.pedido-chat')?.innerText || ''`)).includes('git push'));
    console.log('[suite] (permissão lida:', JSON.stringify(await js(`window.canvas.conversaPermissao(${JSON.stringify(idT)})`)), JSON.stringify(await js(`${visivel}.querySelector('.pedido-chat')?.innerText`)), ')');
    await print('v3-permissao');
    await clicar('.botoes-pedido button', 'Negar');
    await esperar(3000);
    checar('Negar aperta a opção certa', (await js(`${visivel}.querySelector('.xterm-rows').textContent`)).includes('ESCOLHEU=3'));

    // Mover fixa o bloco; Arrumar devolve
    await clicar('.cabecalho .link', 'Ver terminal');
    await esperar(500);
    checar('Ver terminal mostra o terminal', await js(`getComputedStyle(${visivel}.querySelector('.corpo-terminal')).visibility === 'visible' && !${visivel}.querySelector('.conversa')`));
    await clicar('.cabecalho .link', 'Ver conversa');
    const caixaDe = () => js(`(() => { const r = ${bloco}.querySelector('.cabecalho strong').getBoundingClientRect(); return [Math.round(r.left + 5), Math.round(r.top + 5)]; })()`);
    await clicar('.barra button', 'Arrumar');
    await esperar(1200);
    const [x, y] = await caixaDe();
    janela.focus();
    const mouse = (type, mx, my) => janela.webContents.sendInputEvent({ type, x: mx, y: my, button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    mouse('mouseDown', x, y);
    for (let i = 1; i <= 8; i++) { mouse('mouseMove', x + i * 10, y + i * 20); await esperar(40); }
    mouse('mouseUp', x + 80, y + 160);
    await esperar(900);
    const [x2, y2] = await caixaDe();
    checar('bloco movido fica onde o usuário pôs', Math.abs(x2 - x - 80) < 25 && Math.abs(y2 - y - 160) < 25, `${x},${y} -> ${x2},${y2}`);
    checar('os outros desviam dele', (await sobrepostos()) === '', await sobrepostos());
    await clicar('.barra button', 'Arrumar');
    await esperar(1200);
    const [x3, y3] = await caixaDe();
    checar('Arrumar devolve o bloco ao lugar', Math.abs(x3 - x) < 6 && Math.abs(y3 - y) < 6, `${x3},${y3}`);
    await print('v3-arrumado');
    await clicar('.barra button', 'Limpar');
    await esperar(600);
    checar('Limpar concluídos tira o vídeo aprovado', !(await js(`Boolean(${bloco})`)) && fs.existsSync(v2));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fase === 'renders') {
    // Barra de progresso: um render de mentira por pasta (com quadro vazio e quadro de fora) e um por passo.
    const { pathToFileURL } = require('url');
    process.env.KATARINA_RENDERS = c.PASTA_RENDERS;
    const prog = await import(pathToFileURL('C:/Users/User/Katarina/lib/progresso.mjs').href);
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-teste-renders-'));
    const quadro = (n, texto = 'x') => fs.writeFileSync(path.join(dir, `q-${String(n).padStart(4, '0')}.png`), texto);
    const tela = () => js(`document.querySelector('.renders')?.innerText || ''`);
    const barra = () => js(`document.querySelector('.trilho-render')?.getAttribute('aria-valuenow')`);
    checar('sem render, sem barra', (await tela()) === '');
    prog.iniciar({ nome: 'Episódio de teste', alvo: dir, de: 1, ate: 20 });
    for (let i = 1; i <= 4; i++) quadro(i);
    quadro(5, ''); // reservado pelo Blender, ainda vazio
    quadro(99); // fora da faixa
    await esperar(2500);
    const t1 = await tela();
    checar('conta só quadros prontos da faixa', t1.includes('4 de 20 quadros') && (await barra()) === '20', t1);
    checar('sem ritmo ainda, não inventa tempo', t1.includes('calculando'), t1);
    quadro(5);
    for (let i = 6; i <= 10; i++) quadro(i);
    await esperar(2500);
    const t2 = await tela();
    checar('avança e estima o tempo', t2.includes('10 de 20 quadros') && t2.includes('faltam'), t2);
    prog.iniciar({ nome: 'Por passo', alvo: path.join(dir, 'video.mp4'), total: 200 });
    prog.passo(path.join(dir, 'video.mp4'), 50);
    await esperar(2500);
    checar('dois renders ao mesmo tempo', (await js(`document.querySelectorAll('.render').length`)) === 2 && (await tela()).includes('50 de 200'), await tela());
    await print('renders');
    for (let i = 11; i <= 20; i++) quadro(i);
    await esperar(2500);
    checar('quadros completos: montando', (await tela()).includes('montando o vídeo'), await tela());
    prog.fim(dir);
    prog.fim(path.join(dir, 'video.mp4'), 'faltou memória');
    await esperar(2500);
    const t3 = await tela();
    checar('mostra pronto e erro', t3.includes('pronto') && t3.includes('faltou memória'), t3);
    await print('renders-fim');
    await js(`document.querySelectorAll('.tirar-render').forEach((b) => b.click())`);
    await esperar(2500);
    checar('× tira a barra e não apaga os quadros', (await tela()) === '' && fs.readdirSync(dir).length === 21);

    // Parado, volta a andar e some: direto no módulo, com o relógio adiantado.
    const renders = require('./renders.js');
    const pasta = path.join(dir, 'registros');
    fs.mkdirSync(pasta);
    fs.writeFileSync(path.join(pasta, 'abc123.json'), JSON.stringify({ nome: 'p', alvo: dir, de: 1, ate: 30, inicio: 1 }));
    const agora = Date.now();
    await renders.listar(pasta, agora);
    checar('3 min sem quadro novo: parado', (await renders.listar(pasta, agora + 200000))[0]?.estado === 'parado');
    quadro(21);
    checar('quadro novo: volta a renderizar', (await renders.listar(pasta, agora + 210000))[0]?.estado === 'renderizando');
    checar('parado por 2 h some', (await renders.listar(pasta, agora + 3 * 3600000)).length === 0);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fase === 'layout') {
    // Responsividade: clica em cada controle da barra, da lateral e dos blocos, nos dois modos e em larguras
    // diferentes, e confere que nada muda de tamanho, vaza da barra ou corta texto. KC_LAYOUT_VOLTAS repete.
    const medir = () => js(`(() => {
      const vis = ${visivel};
      const tam = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; };
      const barra = vis?.querySelector('.barra');
      const bb = barra?.getBoundingClientRect();
      const fora = [];
      if (barra) for (const f of barra.querySelectorAll(':scope > :not(.pedido)')) { // o pedido é um balão abaixo da barra
        const b = f.getBoundingClientRect();
        if (b.width && (b.right > bb.right + 1 || b.bottom > bb.bottom + 1 || b.top < bb.top - 1)) fora.push((f.className || f.tagName).toString().split(' ')[0]);
      }
      const visiveis = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent && !e.closest('.caixa-espaco[style*="none"]'));
      const vazando = visiveis('.barra, .topo-lateral, .abas-lateral, .cabecalho, .item-projeto, .botao-busca, .lateral, .conteudo-lateral')
        .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className.split(' ')[0]);
      const controles = visiveis('.barra > button, .barra > select, .barra > input, .barra .apps > button, .barra .servico button');
      return {
        lateral: tam(document.querySelector('.lateral')), topo: tam(document.querySelector('.topo-lateral')),
        abas: tam(document.querySelector('.abas-lateral')), barra: tam(barra),
        cabecalhos: [...new Set([...vis.querySelectorAll('.cabecalho')].map((e) => Math.round(e.getBoundingClientRect().height)))].sort(),
        alturas: [...new Set(controles.map((e) => Math.round(e.getBoundingClientRect().height)))].sort(),
        fontes: [...new Set(controles.filter((e) => !e.matches('input.pasta')).map((e) => getComputedStyle(e).fontSize))].sort(), // a pasta usa a fonte de código, menor
        textos: ['.corpo-nota p', '.corpo-nota h1', '.corpo-git .commit', '.item-projeto .meta', '.cabecalho strong']
          .map((sel) => { const e = vis.querySelector(sel) || document.querySelector(sel); return sel + ' ' + (e ? getComputedStyle(e).fontSize : '-'); }),
        fora, vazando,
      };
    })()`);
    const tecla = (sel, key) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); return true; })()`);
    const modelo = () => js(`(() => { const s = ${visivel}.querySelector('select.modelos'); const o = [...s.options].find((x) => x.value); if (!o) return false; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const acoes = [
      ['aba Tarefas', () => abaLateral('Tarefas')],
      ['aba Projetos', () => abaLateral('Projetos')],
      ['Apps aberto', () => clicar('.barra .apps > button', 'Apps')],
      ['Apps fechado', () => clicar('.barra .apps > button', 'Apps')],
      ['+ Nota (campo do pedido)', () => clicar(`.barra button`, 'Nota')],
      ['pedido fechado', () => tecla('.barra input.pedido', 'Escape')],
      ['Modelos (campo do pedido)', modelo],
      ['modelo fechado', () => tecla('.barra input.pedido', 'Escape')],
      ['+ Sessão', () => clicar('.barra button', 'Nova conversa')],
      ['busca aberta', () => clicar('.botao-busca', 'Buscar')],
      ['busca fechada', () => tecla('.paleta input', 'Escape')],
      ['projeto Geral', () => abrirProjeto('Geral')],
      ['projeto GarimpaTech', () => abrirProjeto('GarimpaTech')],
    ];
    const larguras = [[1600, 900], [1100, 760]];
    const voltas = Number(process.env.KC_LAYOUT_VOLTAS || 2);
    await abrirProjeto('GarimpaTech');
    await esperar(2500);
    for (let volta = 1; volta <= voltas; volta++) {
      for (const modo of ['Escuro']) {
        for (const [w, h] of larguras) {
          janela.setSize(w, h);
          await esperar(700);
          const base = await medir();
          const tag = `[v${volta} ${modo} ${w}px]`;
          checar(`${tag} barra numa linha só, nada fora dela`, base.fora.length === 0, JSON.stringify(base.fora));
          checar(`${tag} nada vazando`, base.vazando.length === 0, JSON.stringify(base.vazando));
          checar(`${tag} controles da barra com a mesma altura`, base.alturas.length === 1, JSON.stringify(base.alturas));
          checar(`${tag} controles com uma fonte só`, base.fontes.length === 1, JSON.stringify(base.fontes));
          for (const [nome, fazer] of acoes) {
            await fazer();
            await esperar(500);
            const m = await medir();
            const mudou = ['lateral', 'topo', 'abas', 'barra'].filter((k) => JSON.stringify(m[k]) !== JSON.stringify(base[k]));
            checar(`${tag} ${nome}: tamanhos estáveis`, mudou.length === 0, mudou.map((k) => `${k} ${base[k]} -> ${m[k]}`).join('; '));
            checar(`${tag} ${nome}: nada fora/vazando`, m.fora.length === 0 && m.vazando.length === 0, JSON.stringify({ fora: m.fora, vazando: m.vazando }));
          }
          if (volta === 1) await print(`layout-${modo.toLowerCase()}-${w}`);
        }
      }
    }
  }

  if (fase === 'desempenho') {
    // Mede, não aprova: um Geral carregado (3 conversas trabalhando, 3 subagentes, 4 notas, git e 4 imagens), parado,
    // arrastando a tela e movendo um bloco. Compare sempre com outra versão medida na mesma hora (o PC muda).
    await abrirProjeto('Geral');
    await esperar(1500);
    const { app } = require('electron');
    const { monitorEventLoopDelay } = require('perf_hooks');
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-teste-perf-'));
    const notas = ['Projetos/Katarina Canvas.md', 'Projetos/GarimpaTech.md', 'Projetos/Katarina.md', 'Início.md'].filter((n) => fs.existsSync(path.join(VAULT, n)));
    const png = fs.readFileSync(path.join(__dirname, 'icone.png'));
    const imagens = [1, 2, 3, 4].map((i) => { const p = path.join(dir, `quadro${i}.png`); fs.writeFileSync(p, png); return p; });
    const term = (i) => ({ id: `tperf${i}`, type: 'terminal', x: 0, y: 0, width: 460, height: 740, titulo: `Conversa ${i}`, cwd: 'C:\\Users\\User\\Katarina', comando: 'claude' });
    const nos = [1, 2, 3].map(term)
      .concat(notas.map((caminho, i) => ({ id: `nperf${i}`, type: 'nota', x: 0, y: 0, width: 520, height: 480, caminho })))
      .concat([{ id: 'gperf', type: 'git', x: 0, y: 0, width: 520, height: 420, pasta: __dirname }])
      .concat(imagens.map((caminho, i) => ({ id: `mperf${i}`, type: 'midia', x: 0, y: 0, width: 340, height: 440, midia: { chave: `quadro${i}`, titulo: `quadro${i}`, tipo: 'image', atual: 0, versoes: [{ caminho, v: 1, mtime: 1, estado: 'espera', notas: [] }] } })))
      .concat([{ id: 'olho', type: 'olho', x: 0, y: 0 }]);
    await js(`window.canvas.espacosGravar('geral', ${JSON.stringify({ nome: 'Geral', nos, arestas: [], visao: { x: 20, y: 20, zoom: 0.45 } })})`);
    janela.webContents.reload();
    await esperar(6000);
    const ids = ['tperf1', 'tperf2', 'tperf3'];
    ids.forEach((id, k) => {
      const t = terminais.get(id);
      const base = path.join(dir, `00000000-0000-4000-8000-00000000000${k}`);
      const linhas = [];
      for (let i = 0; i < 120; i++) {
        linhas.push(JSON.stringify({ uuid: `u${k}-${i}`, type: 'user', message: { content: `pedido ${i}` } }));
        linhas.push(JSON.stringify({ uuid: `a${k}-${i}`, type: 'assistant', message: { content: [{ type: 'text', text: `Resposta **${i}** com lista:\n\n- um\n- dois\n\n\`codigo\`` }, { type: 'tool_use', id: `x${i}`, name: 'Bash', input: { description: 'passo' } }] } }));
      }
      fs.writeFileSync(`${base}.jsonl`, `${linhas.join('\n')}\n`);
      t.simulada = true;
      t.pastaSessao = base;
      t.sessao = { sessionId: path.basename(base), nome: 'perf', status: 'idle', cwd: dir };
      janela.webContents.send('sessao:status', id, t.sessao);
    });
    await esperar(2500);
    const lag = monitorEventLoopDelay({ resolution: 10 });
    // Tempo de trabalho da página (script, estilo, layout) pelo próprio Chromium: varia menos que os quadros por segundo.
    janela.webContents.debugger.attach();
    await janela.webContents.debugger.sendCommand('Performance.enable');
    const trabalho = async () => Object.fromEntries((await janela.webContents.debugger.sendCommand('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    let movimentos = 0;
    const medir = async (nome, seg, durante) => {
      movimentos = 0;
      const w0 = await trabalho();
      app.getAppMetrics(); // zera a janela de CPU
      lag.reset(); lag.enable();
      await js(`(() => { window.__q = []; window.__medindo = true; let a = performance.now(); const f = (t) => { window.__q.push(t - a); a = t; if (window.__medindo) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
      const fim = Date.now() + seg * 1000;
      if (durante) await durante(fim); else await esperar(seg * 1000);
      const w1 = await trabalho();
      const dif = (k) => Math.round((w1[k] - w0[k]) * 1000);
      const q = (await js('window.__medindo = false; window.__q')).slice(1).sort((a, b) => a - b);
      lag.disable();
      const cpu = {};
      for (const m of app.getAppMetrics()) cpu[m.type] = Math.round(((cpu[m.type] || 0) + m.cpu.percentCPUUsage) * 10) / 10;
      const r = { nome, fps: Math.round((1000 * q.length) / q.reduce((s, x) => s + x, 0)), mediana: Math.round(q[q.length >> 1]), p95: Math.round(q[Math.floor(q.length * 0.95)]), acimaDe50ms: q.filter((x) => x > 50).length, cpuTela: cpu.Tab, cpuGpu: cpu.GPU, cpuMain: cpu.Browser, travaMainMs: Math.round(lag.max / 1e6), trabalhoMs: dif('TaskDuration'), scriptMs: dif('ScriptDuration'), estiloMs: dif('RecalcStyleDuration'), layoutMs: dif('LayoutDuration'), ...(movimentos && { msPorMovimento: Math.round((100 * dif('TaskDuration')) / movimentos) / 100 }) };
      console.log('[perf]', JSON.stringify(r));
      return r;
    };
    const area = await js(`(() => { const r = ${visivel}.querySelector('.area').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()`);
    const mouse = (type, x, y) => janela.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    const arrastar = (x, y) => async (fim) => {
      mouse('mouseDown', x, y);
      for (let i = 0; Date.now() < fim; i++) { mouse('mouseMove', x + Math.round(60 * Math.sin(i / 12)), y + Math.round(40 * Math.sin(i / 9))); movimentos++; await esperar(16); }
      mouse('mouseUp', x, y);
    };
    const r = [await medir('parado', 6)];
    ids.forEach((id, k) => {
      terminais.get(id).sessao.status = 'busy';
      janela.webContents.send('sessao:status', id, { ...terminais.get(id).sessao });
      janela.webContents.send('agente:novo', id, { id: `ag${k}`, tipo: 'pesquisador', profundidade: 1 });
      janela.webContents.send('agente:status', id, `ag${k}`, 'rodando');
    });
    await esperar(1500);
    r.push(await medir('trabalhando', 6));
    r.push(await medir('trabalhando, arrastando a tela', 6, arrastar(area[0] + area[2] - 30, area[1] + area[3] - 90)));
    const titulo = await js(`(() => { const b = ${visivel}.querySelector('.bloco.nota .cabecalho strong').getBoundingClientRect(); return [Math.round(b.left + 5), Math.round(b.top + 4)]; })()`);
    r.push(await medir('trabalhando, movendo um bloco', 6, arrastar(...titulo)));
    const css = await janela.webContents.insertCSS('.app *, .app *::after { animation: none !important; }');
    await esperar(500);
    r.push(await medir('trabalhando, sem animações', 6));
    await janela.webContents.removeInsertedCSS(css);
    const t0 = Date.now();
    await js('window.canvas.projetosListar()');
    console.log('[perf]', JSON.stringify({ nome: 'listar projetos', ms: Date.now() - t0 }));
    await print('desempenho');
    checar('mediu os 5 cenários', r.every((x) => x.fps > 0), r.map((x) => x.fps).join(' '));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fase === 'navegar') {
    // Focar, fixar, lista de blocos e conversas lado a lado, num Geral montado para o teste (3 terminais, 2 notas).
    const notas = ['Início.md', 'Projetos/Katarina Canvas.md'];
    const nos = [1, 2, 3].map((i) => ({ id: `tnav${i}`, type: 'terminal', x: 0, y: 0, width: 460, height: 740, titulo: `Conversa ${i}`, cwd: 'C:\\Users\\User\\Katarina', comando: 'claude' }))
      .concat(notas.map((caminho, i) => ({ id: `nnav${i}`, type: 'nota', x: 0, y: 0, width: 520, height: 480, caminho })))
      .concat([{ id: 'olho', type: 'olho', x: 0, y: 0 }]);
    await abrirProjeto('Geral');
    await js(`window.canvas.espacosGravar('geral', ${JSON.stringify({ nome: 'Geral', nos, arestas: [], visao: { x: 20, y: 20, zoom: 0.5 } })})`);
    const recarregar = async () => { janela.webContents.reload(); await esperar(4500); };
    await recarregar();
    const no = (id) => `document.querySelector('.react-flow__node[data-id="${id}"]')`;
    const caixas = () => js(`Object.fromEntries([...${visivel}.querySelectorAll('.react-flow__node')].map((e) => { const m = new DOMMatrix(e.style.transform); return [e.dataset.id, [Math.round(m.e), Math.round(m.f), e.offsetWidth, e.offsetHeight].join()]; }))`);
    const naTela = (id) => js(`(() => { const r = ${no(id)}.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()`);
    const zoom = () => js(`new DOMMatrix(${visivel}.querySelector('.react-flow__viewport').style.transform).a`);
    const tecla = (key) => js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    const mouse = (type, x, y) => janela.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    const arrastar = async (id, dx, dy) => {
      const [x, y] = await js(`(() => { const r = ${no(id)}.querySelector('.cabecalho strong').getBoundingClientRect(); return [Math.round(r.left + 5), Math.round(r.top + 4)]; })()`);
      mouse('mouseDown', x, y);
      for (let i = 1; i <= 8; i++) { mouse('mouseMove', x + (dx * i) / 8, y + (dy * i) / 8); await esperar(30); }
      mouse('mouseUp', x + dx, y + dy);
      await esperar(700);
    };
    const botao = (id, qual) => js(`${no(id)}.querySelector('.botoes-bloco .${qual}').click()`);
    const layoutSalvo = async (id) => { await esperar(1100); return (await js('window.canvas.espacosLer()')).espacos.geral.nos.find((n) => n.id === id); };

    // Fixar: não arrasta, o Arrumar respeita, sobrevive a reabrir e, solto, volta a obedecer
    const inicio = await caixas();
    janela.focus();
    await arrastar('nnav0', 60, 90);
    const movida = (await caixas()).nnav0;
    checar('bloco solto arrasta', movida !== inicio.nnav0, `${inicio.nnav0} -> ${movida}`);
    await botao('nnav0', 'fixar');
    await esperar(300);
    await arrastar('nnav0', 80, 40);
    checar('fixado não arrasta', (await caixas()).nnav0 === movida, (await caixas()).nnav0);
    await js(`${no('tnav2')} && true`);
    await clicar('.barra button', 'Arrumar');
    await esperar(1000);
    const arrumado = await caixas();
    checar('Arrumar não tira o fixado do lugar', arrumado.nnav0 === movida, arrumado.nnav0);
    const sobrepostos = Object.entries(arrumado).filter(([a, x]) => Object.entries(arrumado).some(([b, y]) => {
      if (a >= b) return false;
      const [ax, ay, aw, ah] = x.split(',').map(Number); const [bx, by, bw, bh] = y.split(',').map(Number);
      return ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
    })).map(([a]) => a);
    checar('os outros desviam do fixado', sobrepostos.length === 0, sobrepostos.join());
    checar('fixado vai para o layout salvo', (await layoutSalvo('nnav0')).preso === true);
    await print('navegar-fixado');
    await recarregar();
    checar('reabrir mantém o fixado e o lugar', (await caixas()).nnav0 === movida && await js(`Boolean(${no('nnav0')}.querySelector('.fixar.preso'))`), (await caixas()).nnav0);
    await botao('nnav0', 'fixar');
    await esperar(300);
    checar('soltar não faz o bloco pular', (await caixas()).nnav0 === movida);
    await clicar('.barra button', 'Arrumar');
    await esperar(1000);
    checar('solto, o Arrumar volta a valer', (await caixas()).nnav0 === inicio.nnav0, (await caixas()).nnav0);

    // Focar e voltar
    const z0 = await zoom();
    await botao('tnav2', 'focar');
    await esperar(700);
    const area = await js(`(() => { const r = ${visivel}.querySelector('.area').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()`);
    const f = await naTela('tnav2');
    checar('focar aproxima e enquadra o bloco', (await zoom()) > z0 && f[3] > area[3] * 0.85 && f[1] >= area[1] && f[1] + f[3] <= area[1] + area[3] + 1, `zoom ${z0} -> ${await zoom()}, bloco ${f}, área ${area}`);
    await print('navegar-foco');
    await botao('tnav2', 'focar');
    await esperar(700);
    checar('de novo no botão volta à vista de antes', Math.abs((await zoom()) - z0) < 0.01, String(await zoom()));

    // Lista de blocos
    await tecla('B');
    await esperar(400);
    const itens = await js(`[...document.querySelectorAll('.menu-blocos .item-bloco .titulo')].map((e) => e.textContent)`);
    checar('Ctrl+Shift+B lista os blocos abertos', itens.length === 5 && itens.some((t) => t.startsWith('Conversa 3')) && itens.includes('Início'), itens.join(' | '));
    await print('navegar-lista');
    await clicar('.item-bloco', 'Conversa 3');
    await esperar(1000);
    const c3 = await naTela('tnav3');
    checar('escolher leva até o bloco', c3[0] >= area[0] && c3[0] + c3[2] <= area[0] + area[2] && c3[1] >= area[1] - 1 && c3[1] + c3[3] <= area[1] + area[3] + 1, c3.join());
    await abrirProjeto('GarimpaTech');
    await esperar(2500);
    await tecla('B');
    await esperar(400);
    const outros = await js(`[...document.querySelectorAll('.menu-blocos .titulo-grupo')].map((e) => e.textContent).join()`);
    await clicar('.item-bloco', 'Conversa 1');
    await esperar(1800);
    checar('pula para bloco de outro projeto aberto', outros.includes('Geral') && (await js(`${visivel}.querySelector('.nome-espaco').textContent`)) === 'Geral', outros);

    // Lado a lado e de volta
    const pids = () => ['tnav1', 'tnav2', 'tnav3'].map((i) => terminais.get(i)?.proc.pid).join();
    const antes = await caixas();
    const pidsAntes = pids();
    await clicar('.barra button', 'Lado a lado');
    await esperar(900);
    const lado = await Promise.all(['tnav1', 'tnav2', 'tnav3'].map(naTela));
    checar('três conversas lado a lado, mesma altura, sem sobrepor', lado.every((c, i) => c[1] === lado[0][1] && c[3] === lado[0][3] && (i === 0 || c[0] >= lado[i - 1][0] + lado[i - 1][2])) && lado[2][0] + lado[2][2] <= area[0] + area[2], JSON.stringify(lado));
    checar('os outros blocos somem da vista', (await js(`getComputedStyle(${no('nnav0')}).visibility`)) === 'hidden');
    checar('nenhuma sessão reinicia', pids() === pidsAntes, pids());
    const s1 = await layoutSalvo('tnav1');
    checar('o layout salvo guarda o lugar de antes', [s1.x, s1.y, s1.width, s1.height].join() === antes.tnav1, JSON.stringify(s1).slice(0, 120));
    await print('navegar-lado');
    await clicar('.barra button', 'Nova conversa');
    await esperar(1500);
    checar('sessão nova entra na fila', (await js(`${visivel}.querySelectorAll('.na-pilha').length`)) === 4);
    const nova = await js(`[...${visivel}.querySelectorAll('.na-pilha')].map((e) => e.dataset.id).find((i) => !i.startsWith('tnav'))`);
    await js(`${no(nova)}.querySelector('.fechar').click()`);
    await esperar(900);
    checar('sessão fechada sai da fila', (await js(`${visivel}.querySelectorAll('.na-pilha').length`)) === 3);
    await tecla('L');
    await esperar(900);
    const depois = await caixas();
    checar('desempilhar devolve cada bloco ao lugar e tamanho', JSON.stringify(depois) === JSON.stringify(antes), JSON.stringify({ antes, depois }));
    checar('e as sessões continuam as mesmas', pids() === pidsAntes);
    await tecla('L');
    await esperar(700);
    await js(`window.dispatchEvent(new CustomEvent('kc:ir', { detail: { espaco: 'geral', no: 'nnav1' } }))`);
    await esperar(1300);
    checar('ir para um bloco fora da fila desempilha', !(await js(`Boolean(${visivel}.querySelector('.na-pilha'))`)) && (await js(`getComputedStyle(${no('nnav1')}).visibility`)) === 'visible');
  }

  if (fase === 'agentes') {
    // Mapa dos agentes: lista real de ~/.claude/agents e estado vindo de uma sessão de mentira (transcrições temporárias).
    const pastaAgentes = path.join(require('os').homedir(), '.claude', 'agents');
    const arquivos = fs.readdirSync(pastaAgentes).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
    await abrirProjeto('Geral');
    await esperar(1500);
    const [idT] = await terminaisVisiveis();
    const t = terminais.get(idT);
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kc-teste-ag-'));
    const base = path.join(dir, '00000000-0000-4000-8000-0000000000aa');
    fs.mkdirSync(path.join(base, 'subagents'), { recursive: true });
    fs.writeFileSync(`${base}.jsonl`, '');
    t.simulada = true;
    t.pastaSessao = base;
    t.sessao = { sessionId: path.basename(base), nome: 'teste', status: 'idle', cwd: dir };
    t.ultimaSessao = t.sessao.sessionId;
    janela.webContents.send('sessao:status', idT, t.sessao);
    const sub = (id) => path.join(base, 'subagents', `agent-${id}`);
    const linha = (id, o) => fs.appendFileSync(`${sub(id)}.jsonl`, `${JSON.stringify(o)}\n`);
    const nascer = (id, tipo) => {
      fs.writeFileSync(`${sub(id)}.meta.json`, JSON.stringify({ agentType: tipo, spawnDepth: 1 }));
      linha(id, { type: 'user', message: { content: `tarefa do ${tipo}` } });
      linha(id, { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'x' } }] } });
    };
    const botao = () => js(`document.querySelector('.botao-agentes').textContent.trim()`);
    const trabalhando = () => js(`[...document.querySelectorAll('.agente-mapa.ativo strong')].map((e) => e.textContent).sort().join()`);

    checar('sem ninguém rodando, o botão não conta nada', (await botao()) === 'Agentes', await botao());
    await clicar('.botao-agentes', 'Agentes');
    await esperar(600);
    const mapa = await js(`[...document.querySelectorAll('.area-agentes')].map((a) => [a.querySelector('h3').firstChild.textContent.trim(), [...a.querySelectorAll('.agente-mapa strong')].map((e) => e.textContent)])`);
    checar('todos os agentes do disco aparecem uma vez', JSON.stringify(mapa.flatMap(([, l]) => l).sort()) === JSON.stringify(arquivos.sort()), `${mapa.flatMap(([, l]) => l).length} de ${arquivos.length}`);
    checar('agrupados por área', mapa.length >= 5 && mapa.find(([a]) => a === 'Animação')?.[1].includes('animador-2d') && mapa.find(([a]) => a === 'Marketing')?.[1].includes('copywriter'), mapa.map(([a, l]) => `${a}:${l.length}`).join(' '));
    checar('ninguém aparece trabalhando à toa', (await trabalhando()) === '' && (await js(`document.querySelector('.conta-agentes').textContent`)).includes('nenhum trabalhando'));
    await print('agentes-livres');

    nascer('a1', 'copywriter');
    nascer('a2', 'pesquisador');
    nascer('a3', 'Explore');
    await esperar(2500);
    checar('quem começa a rodar aparece trabalhando', (await trabalhando()) === 'Explore,copywriter,pesquisador', await trabalhando());
    checar('o botão da lateral conta', (await botao()).includes('3 trabalhando'), await botao());
    await print('agentes-trabalhando');
    await esperar(4500); // 4 s sem novidade não é fim: pode ser um comando demorado
    checar('calado não é terminado', (await trabalhando()) === 'Explore,copywriter,pesquisador', await trabalhando());
    fs.writeFileSync(`${sub('a1')}.meta.json`, JSON.stringify({ agentType: 'copywriter', finished: true }));
    linha('a2', { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
    await esperar(6500);
    checar('terminado e interrompido saem', (await trabalhando()) === 'Explore', await trabalhando());
    await clicar('.presenca', 'trabalhando');
    await esperar(1200);
    checar('clicar em quem trabalha leva ao bloco dele', !(await js(`Boolean(document.querySelector('.mapa-agentes'))`)) && await js(`(() => { const r = document.querySelector('.react-flow__node[data-id="ag:${idT}:a3"]').getBoundingClientRect(); return r.left > 200 && r.right <= innerWidth && r.top > 0 && r.bottom <= innerHeight; })()`));
    t.simulada = false; // a sessão some: o subagente dela não pode continuar "rodando"
    await esperar(6500);
    checar('sessão encerrada: ninguém trabalhando', (await botao()) === 'Agentes', await botao());
    checar('e o bloco dele diz isso', (await js(`document.querySelector('.react-flow__node[data-id="ag:${idT}:a3"] .cabecalho .sub').textContent`)) === 'sessão encerrada');

    // Abrir conversa com um agente, em outro projeto que ainda não estava aberto
    await clicar('.botao-agentes', 'Agentes');
    await esperar(500);
    await js(`(() => { const s = document.querySelector('.mapa-agentes select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'p:GarimpaTech'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await clicar('.abrir-agente', 'revisor');
    await esperar(3500);
    const novo = [...terminais.values()].filter((x) => x.agente === 'revisor');
    checar('clicar abre uma conversa com o agente no projeto escolhido', novo.length === 1 && novo[0].espaco === 'p:GarimpaTech' && (await js(`${visivel}.querySelector('.nome-espaco').textContent`)) === 'GarimpaTech', JSON.stringify(novo.map((x) => x.espaco)));
    const salvo = (await js('window.canvas.espacosLer()')).espacos['p:GarimpaTech'].nos.find((n) => n.agente);
    checar('o layout lembra o agente', salvo?.agente === 'revisor' && salvo.titulo === 'revisor');
    checar('comando do claude com o agente', / --agent revisor( |$)/.test(c.comandoClaude('C:\\Users\\User\\Katarina', null, 'revisor')), c.comandoClaude('C:\\Users\\User\\Katarina', null, 'revisor').slice(0, 80));
    checar('nome inventado ou perigoso não entra no comando', !['nao-existe', 'revisor; calc', '../x'].some((n) => c.comandoClaude('C:\\', null, n).includes('--agent')));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fase === 'falar') {
    // Caixa "Fale com a Katarina": destino pelo texto, por @, pela lista e pela IA (de mentira aqui), sempre visível antes.
    const campo = `document.querySelector('.linha-falar textarea')`;
    const digitar = async (v) => { await js(`(() => { const e = ${campo}; e.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, ${JSON.stringify(v)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await esperar(250); };
    const enter = async (ms = 700) => { await js(`${campo}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`); await esperar(ms); };
    const destino = () => js(`document.querySelector('.destino').textContent`);
    const resposta = () => js(`document.querySelector('.resposta-falar')?.textContent || ''`);
    const espaco = () => js(`${visivel}.querySelector('.nome-espaco').textContent`);
    const conversas = () => [...terminais.values()].length;
    const ultima = () => [...terminais.values()].pop();
    await abrirProjeto('Geral');
    await esperar(1500);
    const n0 = conversas();

    // Texto que diz o projeto
    await digitar('arruma o carrossel do garimpatech');
    checar('reconhece o projeto citado, antes de enviar', (await destino()) === 'GarimpaTech' && conversas() === n0, await destino());
    await digitar('Katarina, me ajuda com uma receita');
    checar('"Katarina" sozinha é ela, não o projeto', (await destino()) === 'Automático', await destino());
    await digitar('no Katarina Canvas o botão sumiu');
    checar('nome mais longo ganha', (await destino()) === 'Katarina Canvas', await destino());
    await digitar('compara o garimpatech com o n8n');
    checar('dois projetos citados: não escolhe', (await destino()) === 'Automático', await destino());
    await enter();
    const duvida = await resposta();
    checar('e pergunta qual, sem abrir nada', duvida.includes('De qual projeto é?') && duvida.includes('GarimpaTech') && duvida.includes('n8n') && conversas() === n0, duvida);
    await print('falar-duvida');

    // @ abre a lista; Enter escolhe; o pedido vai inteiro e sem o @
    await digitar('@garim');
    checar('@ filtra os projetos', (await js(`document.querySelector('.menu-falar .marcado')?.textContent`)) === 'GarimpaTech');
    await print('falar-arroba');
    await enter(300);
    checar('Enter na lista escolhe e não envia', (await destino()) === 'GarimpaTech' && (await js(`${campo}.value`)) === '' && conversas() === n0);
    await digitar('faz um teste & responde "ok" com acentuação');
    await enter(3500);
    checar('abre a conversa no projeto certo, com o pedido', conversas() > n0 && (await espaco()) === 'GarimpaTech' && [...terminais.values()].some((t) => t.espaco === 'p:GarimpaTech' && t.promptInicial === 'faz um teste & responde "ok" com acentuação'), `${await espaco()} ${JSON.stringify([...terminais.values()].map((t) => t.promptInicial))}`);
    checar('uma conversa só com o pedido', [...terminais.values()].filter((t) => t.promptInicial?.startsWith('faz um teste')).length === 1);
    checar('depois de enviar, a caixa volta ao começo', (await js(`${campo}.value`)) === '' && (await destino()) === 'Automático');
    await digitar('@garimpatech ');
    checar('@projeto digitado inteiro também vale', (await destino()) === 'GarimpaTech' && (await js(`${campo}.value`)) === '');
    await js(`document.querySelector('.limpar-destino').click()`);

    // Colar imagem: miniatura, tirar, e o caminho vai no pedido sem decidir o projeto
    const colarImagem = async () => { await js(`(async () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d'); x.fillStyle = '#c2305a'; x.fillRect(0, 0, 320, 180); const b = await new Promise((ok) => c.toBlob(ok, 'image/png')); const dt = new DataTransfer(); dt.items.add(new File([b], 'image.png', { type: 'image/png' })); ${campo}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`); await esperar(900); };
    const anexosNaTela = () => js(`JSON.stringify([...document.querySelectorAll('.falar .anexo')].map((a) => a.querySelector('img')?.naturalWidth || 0))`);
    const nImg = conversas();
    await digitar('');
    await colarImagem();
    checar('colar imagem na caixa mostra a miniatura', (await anexosNaTela()) === '[320]' && (await js(`${campo}.value`)) === '', await anexosNaTela());
    checar('o caminho da imagem não escolhe o projeto', (await destino()) === 'Automático', await destino());
    await print('falar-imagem');
    await enter();
    checar('só imagem, sem destino: pergunta o projeto', (await resposta()).includes('De qual projeto é?') && conversas() === nImg, await resposta());
    await js(`document.querySelector('.falar .anexo button').click()`);
    await esperar(200);
    checar('dá para tirar a imagem', (await anexosNaTela()) === '[]' && (await js(`document.querySelector('.linha-falar .principal').disabled`)));
    await colarImagem();
    await digitar('olha esse erro no n8n');
    await enter(3500);
    const comImagem = [...terminais.values()].map((t) => t.promptInicial || '').find((p) => p.startsWith('olha esse erro')) || '';
    const arquivoColado = comImagem.match(/^olha esse erro no n8n "([^"]+\.png)"$/)?.[1];
    checar('o pedido leva a imagem, gravada no disco', Boolean(arquivoColado) && fs.existsSync(arquivoColado) && (await anexosNaTela()) === '[]', comImagem);

    // IA: certa vira sugestão a confirmar; em dúvida, pergunta; se falhar, pergunta
    const pedidos = [];
    let responde = () => ({});
    const real = c.ia.perguntar;
    c.ia.perguntar = async (p) => { pedidos.push(p); return { texto: JSON.stringify(responde(p)) }; };
    const numero = (p, nome) => Number(p.prompt.match(new RegExp(`^(\\d+)\\. ${nome}(:|$)`, 'm'))[1]);
    const n1 = conversas();
    responde = (p) => ({ projeto: numero(p, 'Lives'), certeza: 'alta', outros: [] });
    await digitar('o chefão travou no tiktok');
    await enter();
    checar('IA certa: mostra o destino e espera a confirmação', (await destino()) === 'Lives' && (await resposta()).includes('Parece ser de Lives') && conversas() === n1, await resposta());
    await print('falar-sugestao');
    await digitar('o chefão travou no tiktok de novo');
    checar('mudar o texto desfaz a sugestão', (await destino()) === 'Automático' && (await resposta()) === '');
    responde = (p) => ({ projeto: numero(p, 'Lives'), certeza: 'baixa', outros: [numero(p, 'n8n')] });
    await enter();
    checar('IA em dúvida: pergunta em vez de escolher', (await resposta()).includes('De qual projeto é?') && (await resposta()).includes('n8n') && conversas() === n1, await resposta());
    c.ia.perguntar = async () => { throw new Error('fora do ar'); };
    await digitar('arruma aquilo');
    await enter();
    checar('IA fora do ar: pergunta e não perde o texto', (await resposta()).includes('Não consegui sugerir') && (await js(`${campo}.value`)) === 'arruma aquilo' && conversas() === n1, await resposta());
    await clicar('.resposta-falar button', 'Geral');
    await esperar(2500);
    checar('escolher na pergunta abre lá', (await espaco()) === 'Geral' && ultima().promptInicial === 'arruma aquilo' && ultima().espaco === 'geral', JSON.stringify(ultima().promptInicial));
    checar('só o necessário vai para a IA', pedidos.length === 2 && pedidos.every((p) => p.provedor === 'claude' && p.modelo === 'haiku'), `${pedidos.length} chamadas`);
    c.ia.perguntar = real;

    // Não cobre os blocos nem sai da tela em janela estreita
    janela.setSize(1100, 760);
    await esperar(700);
    checar('cabe na janela estreita, abaixo do canvas', await js(`(() => { const f = document.querySelector('.linha-falar').getBoundingClientRect(); const a = ${visivel}.querySelector('.area').getBoundingClientRect(); const b = document.querySelector('.linha-falar .principal').getBoundingClientRect(); return f.top >= a.bottom && f.bottom <= innerHeight && b.right <= f.right; })()`));
    await print('falar-estreito');
  }

  const falhas = resultados.filter((r) => !r.ok);
  console.log(`[suite] fase ${fase}: ${resultados.length - falhas.length}/${resultados.length} ok${falhas.length ? ` — falharam: ${falhas.map((f) => f.nome).join('; ')}` : ''}`);
};
