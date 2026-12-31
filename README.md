# Katarina Canvas

Canvas visual (Electron + React Flow) para trabalhar com sessões do Claude Code lado a lado: cada projeto vira um espaço com terminais reais, subagentes ao vivo, navegador, notas e tarefas do vault do Obsidian, e o git do projeto.

Faz parte da **Katarina**, uma assistente que roda no Claude Code e usa um vault do Obsidian como segundo cérebro.

## O que tem

- **Espaços por projeto**: a barra lateral lista os projetos do vault (`Projetos/`); cada um abre um canvas com o layout salvo. "+ Novo projeto" cria a nota do projeto (nome, pasta do código, tag); o menu ☰ de cada projeto fecha o projeto, abre a nota no Obsidian ou tira o projeto do canvas sem apagar a nota (volta por "Removidos").
- **Conversa limpa**: cada sessão da Katarina é um chat, lido da transcrição do Claude Code. O terminal roda atrás ("Ver terminal"). Dá para colar print (também na caixa "Fale com a Katarina"), arrastar arquivo, responder permissões e interromper.
- **Vídeos, imagens e áudios**: o que a Katarina cita, manda pelo Telegram ou mostra com `canvas_mostrar` aparece sozinho. Comentário no segundo exato (com o quadro), aprovação e comparação de versões (`ep10-v1.mp4`, `ep10-v2.mp4` dividem um bloco). A resposta vai para a sessão que fez o arquivo.
- **O olho**: mostra se ela trabalha, espera você ou está livre, com a fila do que falta você ver.
- **Arrumação automática**: os blocos entram no lugar sem se sobrepor; o que você move fica onde está ("Arrumar" devolve tudo, menos o que está fixado).
- **Navegar**: focar um bloco, fixar no lugar, lista de blocos abertos (Ctrl+Shift+B, também de outros projetos) e conversas lado a lado (Ctrl+Shift+L), que voltam ao lugar ao desempilhar.
- **Mapa dos agentes** (Ctrl+Shift+A): os de `~/.claude/agents` por área (`agentes.js`, ou `area:` no próprio agente). Quem aparece trabalhando vem das transcrições das sessões abertas. Clicar abre uma conversa com `claude --agent`.
- **Fale com a Katarina** (Ctrl+Shift+F): a caixa do pé abre a conversa no projeto certo. O destino vem de `@projeto`, da lista, do nome no texto ou de uma sugestão do Claude Haiku pela assinatura (`destino.js`), que o usuário confirma.
- **Permissão que se resolve sozinha** (`permissao.js`): some da espera quando há prova (resultado da ferramenta ou menu que saiu da tela).
- **Terminais reais** (node-pty + xterm) rodando o Claude Code, com custo/tokens da sessão e aviso quando a sessão precisa de você.
- **Subagentes ao vivo**, ligados por seta à sessão que os abriu.
- **Navegador** (Chrome por CDP) com perfil próprio por projeto.
- **Notas e tarefas** do vault (formato Obsidian Tasks): arrastar uma tarefa para o canvas abre uma sessão para ela.
- **Git do projeto**: branch, arquivos alterados, diff e últimos commits.
- **Busca** (Ctrl+K) em projetos, notas, tarefas e sessões.
- **Visual próprio**: quase preto e vinho, sobre os componentes do [Astryx](https://github.com/meta/astryx) (`src/estilo.css`).

## Rodar

```bash
npm install
npm start   # build (esbuild) + electron
```

Feito para Windows. Os caminhos da Katarina (`C:\Users\User\Katarina`) e do vault estão fixos no código, ajuste para a sua máquina.

## Testes

Bateria em modo isolado (outras portas, outro perfil do Chrome, dados em pasta temporária):

```bash
KC_TESTE=<pasta-prints> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=1 KC_TESTE_LIMPAR=1 npx electron .
KC_TESTE=<pasta-prints> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=2 npx electron .
```

Outras fases: `KC_TESTE_SUITE=layout` (clica em tudo em duas larguras e mede tamanhos; `KC_LAYOUT_VOLTAS=n` repete) e `KC_TESTE_SUITE=projetos` (criar, remover e restaurar projeto). `KC_TESTE_SUITE=v3` testa chat, mídia, aprovação e arrumação (precisa do ffmpeg). A fase 3 pede `KC_HIBERNAR_MS=8000`; a 4 e a `celular`, `KC_TELEGRAM_MS=3000`.

Também: `navegar`, `agentes`, `falar`, `v3`, `celular`, `historico`, `renders` e `desempenho` (só mede; compare com outra versão medida na mesma hora).
