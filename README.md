# Katarina Canvas

Canvas visual (Electron + React Flow) para trabalhar com sessões do Claude Code lado a lado: cada projeto vira um espaço com terminais reais, subagentes ao vivo, navegador, notas e tarefas do vault do Obsidian, e o git do projeto.

Faz parte da **Katarina**, uma assistente que roda no Claude Code e usa um vault do Obsidian como segundo cérebro.

## O que tem

- **Espaços por projeto**: a barra lateral lista os projetos do vault (`Projetos/`); cada um abre um canvas com o layout salvo. "+ Novo projeto" cria a nota do projeto (nome, pasta do código, tag); o menu ☰ de cada projeto fecha o projeto, abre a nota no Obsidian ou tira o projeto do canvas sem apagar a nota (volta por "Removidos").
- **Terminais reais** (node-pty + xterm) rodando o Claude Code, com custo/tokens da sessão e aviso quando a sessão precisa de você.
- **Subagentes ao vivo**, ligados por seta à sessão que os abriu.
- **Navegador** (Chrome por CDP) com perfil próprio por projeto.
- **Notas e tarefas** do vault (formato Obsidian Tasks): arrastar uma tarefa para o canvas abre uma sessão para ela.
- **Git do projeto**: branch, arquivos alterados, diff e últimos commits.
- **Busca** (Ctrl+K) em projetos, notas, tarefas e sessões.
- **Tema** com o design system [Astryx](https://github.com/meta/astryx): Matcha no modo claro, Stone no escuro (segue o Windows; botão na barra lateral).

## Rodar

```bash
npm install
npm start   # build (esbuild) + electron
```

Feito para Windows. Os caminhos da Katarina (`C:\Users\User\Katarina`) e do vault estão fixos no código, ajuste para a sua máquina.

## Contribuir

Commits no padrão [Conventional Commits](https://www.conventionalcommits.org/pt-br/) (`feat`, `fix`, `docs`…), uma branch e uma PR por mudança. Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).

## Testes

Bateria em modo isolado (outras portas, outro perfil do Chrome, dados em pasta temporária):

```bash
KC_TESTE=<pasta-prints> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=1 KC_TESTE_LIMPAR=1 npx electron .
KC_TESTE=<pasta-prints> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=2 npx electron .
```

Outras fases: `KC_TESTE_SUITE=layout` (clica em tudo nos dois modos e larguras e mede tamanhos; `KC_LAYOUT_VOLTAS=n` repete) e `KC_TESTE_SUITE=projetos` (criar, remover e restaurar projeto).

`KC_TEMA=light|dark` força o modo de cor.
