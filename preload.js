// Ponte segura entre a página (canvas) e o processo principal.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ouvintesDados = new Map();
ipcRenderer.on('pty:dados', (_e, id, dados) => ouvintesDados.get(id)?.(dados));

function ouvir(canal, fn) {
  const h = (_e, ...args) => fn(...args);
  ipcRenderer.on(canal, h);
  return () => ipcRenderer.removeListener(canal, h);
}

contextBridge.exposeInMainWorld('canvas', {
  criarTerminal: (opcoes) => ipcRenderer.invoke('pty:criar', opcoes),
  escrever: (id, dados) => ipcRenderer.send('pty:escrever', id, dados),
  redimensionar: (id, cols, rows) => ipcRenderer.send('pty:redimensionar', id, cols, rows),
  matar: (id) => ipcRenderer.send('pty:matar', id),
  aoReceberDados: (id, fn) => {
    ouvintesDados.set(id, fn);
    return () => ouvintesDados.delete(id);
  },
  aoFimTerminal: (fn) => ouvir('pty:fim', fn),
  aoStatusSessao: (fn) => ouvir('sessao:status', fn),
  aoAbrirSessao: (fn) => ouvir('sessao:abrir', fn),
  aoAvisoSessao: (fn) => ouvir('sessao:aviso', fn),
  aoUsoSessao: (fn) => ouvir('sessao:uso', fn),
  aoArquivosSessao: (fn) => ouvir('sessao:arquivos', fn),
  aoFocarSessao: (fn) => ouvir('sessao:focar', fn),
  aoPedirTela: (fn) => ouvir('pty:pedir-tela', fn),
  devolverTela: (pedido, linhas) => ipcRenderer.send('pty:tela', pedido, linhas),
  abrirArquivo: (caminho) => ipcRenderer.send('arquivo:abrir', caminho),
  // Chat da sessão e mídias (vídeo, imagem, áudio)
  conversaLer: (id) => ipcRenderer.invoke('conversa:ler', id),
  conversaEnviar: (id, texto) => ipcRenderer.invoke('conversa:enviar', id, texto),
  conversaPermissao: (id) => ipcRenderer.invoke('conversa:permissao', id),
  conversaDecidir: (id, resposta) => ipcRenderer.invoke('conversa:decidir', id, resposta),
  conversaParar: (id) => ipcRenderer.send('conversa:parar', id),
  aoItensConversa: (fn) => ouvir('conversa:itens', fn),
  aoMidiaNova: (fn) => ouvir('midia:nova', fn),
  midiaInfo: (caminho) => ipcRenderer.invoke('midia:info', caminho),
  midiaQuadro: (bytes, nome) => ipcRenderer.invoke('midia:quadro', bytes, nome),
  midiaColar: (bytes, nome) => ipcRenderer.invoke('midia:colar', bytes, nome),
  midiaEscolher: (pasta) => ipcRenderer.invoke('midia:escolher', pasta),
  midiaPasta: (caminho) => ipcRenderer.send('midia:pasta', caminho),
  caminhoDoArquivo: (arquivo) => webUtils.getPathForFile(arquivo),
  appsLer: () => ipcRenderer.invoke('apps:ler'),
  appsEditar: () => ipcRenderer.send('apps:editar'),
  appsPrograma: (indice) => ipcRenderer.send('apps:programa', indice),
  buscar: (consulta) => ipcRenderer.invoke('busca:buscar', consulta),
  notaGravar: (caminho, texto, mtime) => ipcRenderer.invoke('nota:gravar', caminho, texto, mtime),
  notaCriar: (titulo) => ipcRenderer.invoke('nota:criar', titulo),

  // Espaços de trabalho, projetos, tarefas e notas do vault
  espacosLer: () => ipcRenderer.invoke('espacos:ler'),
  espacosGravar: (id, dados) => ipcRenderer.send('espacos:gravar', id, dados),
  espacoAtivar: (id) => ipcRenderer.send('espaco:ativar', id),
  espacoFechar: (id) => ipcRenderer.send('espaco:fechar', id),
  projetosListar: () => ipcRenderer.invoke('projetos:listar'),
  projetoCriar: (dados) => ipcRenderer.invoke('projeto:criar', dados),
  projetoOcultar: (nome) => ipcRenderer.invoke('projeto:ocultar', nome),
  projetoMostrar: (nome) => ipcRenderer.invoke('projeto:mostrar', nome),
  projetoEscolherPasta: () => ipcRenderer.invoke('projeto:escolher-pasta'),
  tarefasListar: () => ipcRenderer.invoke('tarefas:listar'),
  tarefaConcluir: (caminho, numero, texto) => ipcRenderer.invoke('tarefas:concluir', caminho, numero, texto),
  historicoListar: (espaco) => ipcRenderer.invoke('historico:listar', espaco),
  custoResumo: () => ipcRenderer.invoke('custo:resumo'),
  notaLer: (caminho) => ipcRenderer.invoke('nota:ler', caminho),
  notaNoObsidian: (caminho) => ipcRenderer.send('nota:obsidian', caminho),
  rendersListar: () => ipcRenderer.invoke('renders:listar'),
  rendersRemover: (id) => ipcRenderer.send('renders:remover', id),
  aoRendersMudou: (fn) => ouvir('renders:mudou', fn),
  aoVaultMudou: (fn) => ouvir('vault:mudou', fn),
  gitEstado: (pasta) => ipcRenderer.invoke('git:estado', pasta),
  servicoEstado: (espaco) => ipcRenderer.invoke('servico:estado', espaco),
  servicoIniciar: (espaco) => ipcRenderer.send('servico:iniciar', espaco),
  servicoParar: (espaco) => ipcRenderer.send('servico:parar', espaco),
  servicoAbrir: (espaco) => ipcRenderer.invoke('servico:abrir', espaco),
  servicoAuxiliares: (espaco) => ipcRenderer.invoke('servico:auxiliares', espaco),
  aoEstadoServico: (fn) => ouvir('servico:estado', fn),
  gitDiff: (pasta, arquivo, codigo) => ipcRenderer.invoke('git:diff', pasta, arquivo, codigo),
  aoNovoAgente: (fn) => ouvir('agente:novo', fn),
  aoInfoAgente: (fn) => ouvir('agente:info', fn),
  aoEventoAgente: (fn) => ouvir('agente:evento', fn),
  aoStatusAgente: (fn) => ouvir('agente:status', fn),
  destinoSugerir: (texto) => ipcRenderer.invoke('destino:sugerir', texto),
  agentesListar: () => ipcRenderer.invoke('agentes:listar'),
  agentesAtivos: () => ipcRenderer.invoke('agentes:ativos'),
  aoAgentesAtivos: (fn) => ouvir('agentes:ativos', fn),

  // Navegador: cada espaço tem o seu (o primeiro argumento é sempre o espaço); os avisos chegam com o espaço.
  aoUsoNavegador: (fn) => ouvir('navegador:uso', fn),
  aoEstadoNav: (fn) => ouvir('nav:estado', fn),
  aoQuadroNav: (fn) => ouvir('nav:quadro', fn),
  aoAbasNav: (fn) => ouvir('nav:abas', fn),
  aoAbaAtualNav: (fn) => ouvir('nav:aba-atual', fn),
  navAtual: (espaco) => ipcRenderer.invoke('nav:atual', espaco),
  navAba: (espaco, id) => ipcRenderer.send('nav:aba', espaco, id),
  navNovaAba: (espaco, url) => ipcRenderer.send('nav:nova-aba', espaco, url),
  aoDialogoNav: (fn) => ouvir('nav:dialogo', fn),
  navResponderDialogo: (espaco, aceitar, texto) => ipcRenderer.send('nav:responder-dialogo', espaco, aceitar, texto),
  navFecharAba: (espaco, id) => ipcRenderer.send('nav:fechar-aba', espaco, id),
  navBloco: (espaco, aberto) => ipcRenderer.send('nav:bloco', espaco, aberto),
  navIr: (espaco, url) => ipcRenderer.send('nav:ir', espaco, url),
  navVoltar: (espaco) => ipcRenderer.send('nav:voltar', espaco),
  navRecarregar: (espaco) => ipcRenderer.send('nav:recarregar', espaco),
  navLogin: (espaco, url) => ipcRenderer.send('nav:login', espaco, url),
  navTamanho: (espaco, largura, altura) => ipcRenderer.send('nav:tamanho', espaco, largura, altura),
  navMouse: (espaco, ev) => ipcRenderer.send('nav:mouse', espaco, ev),
  navRoda: (espaco, ev) => ipcRenderer.send('nav:roda', espaco, ev),
  navTexto: (espaco, texto) => ipcRenderer.send('nav:texto', espaco, texto),
  navCopiar: (espaco) => ipcRenderer.invoke('nav:copiar', espaco),
  navAtalho: (espaco, ev) => ipcRenderer.send('nav:atalho', espaco, ev),
  navTecla: (espaco, ev) => ipcRenderer.send('nav:tecla', espaco, ev),
});
