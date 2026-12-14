# Como contribuir

Padrão do repositório para commits, branches, PRs e versões. Vale para pessoas e para agentes (Claude Code).

## Commits: Conventional Commits

Formato: `tipo(escopo): descrição` — descrição em português, no imperativo ou descritiva, minúscula, sem ponto final, até ~72 caracteres. Corpo opcional explicando o **porquê**.

| Tipo | Quando |
|---|---|
| `feat` | funcionalidade nova para quem usa o canvas |
| `fix` | correção de bug |
| `docs` | só documentação (README, este arquivo, comentários) |
| `style` | visual/CSS sem mudar comportamento |
| `refactor` | muda o código sem mudar comportamento |
| `perf` | desempenho |
| `test` | só testes (`teste-suite.js`) |
| `build` | build, dependências (`package.json`, esbuild) |
| `ci` | GitHub Actions |
| `chore` | manutenção que não se encaixa acima |

Escopos usados aqui: `lateral`, `barra`, `projetos`, `tarefas`, `terminal`, `agentes`, `navegador`, `notas`, `git`, `busca`, `servicos`, `tema`, `testes`, `deps`.

Exemplos:

```
feat(projetos): cria projeto pela interface
fix(barra): campo do pedido não empurra os botões
style(tema): controles com a mesma altura nos dois modos
build(deps): astryx 0.7.25
```

Mudança que quebra algo (formato do `espacos.json`, caminho de dados): `feat!:` ou rodapé `BREAKING CHANGE: ...`.

## Branches e PRs

- Nada direto na `main`: uma branch por mudança, `tipo/assunto-curto` (`feat/menu-projetos`, `fix/barra-estreita`).
- Uma PR por branch, com o título no mesmo formato do commit. O modelo da PR pede o que mudou, como foi testado e prints quando muda a interface.
- Merge com **squash** (um commit limpo por PR na `main`); a branch é apagada depois.
- O CI precisa passar (build e sintaxe).

## Testes antes da PR

```bash
npm run build
KC_TESTE=<pasta> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=1 KC_TESTE_LIMPAR=1 npx electron .
KC_TESTE=<pasta> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=2 npx electron .
KC_TESTE=<pasta> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=layout npx electron .     # se mexeu em CSS/layout
KC_TESTE=<pasta> KC_TESTE_SEM_CLAUDE=1 KC_TESTE_SUITE=projetos npx electron .   # se mexeu em projetos
```

## Versões

[SemVer](https://semver.org/lang/pt-BR/) no `package.json` e tag `vX.Y.Z` no GitHub: `feat` sobe o minor, `fix` o patch e mudança que quebra, o major (enquanto estiver em `0.x`, ela sobe o minor). A release lista as PRs desde a última tag.

## Nunca no repositório

Tokens, chaves, `.env`, dados pessoais, `node_modules/` e `dist/` (o `.gitignore` já cobre os dois últimos).
