# Retomada do redesenho no Antigravity

**2 de dezembro de 2026 · branch `redesign/ui-only`**

O redesenho estava no diretório de trabalho sobre `ff2fe58`. O último registro do Antigravity mostrava o reinício dos contêineres após uma rodada interrompida por falhas de conexão com o Worker local. A [direção artística recuperada](antigravity/direcao-artistica.md) preserva o diagnóstico, os mockups, as amostras anteriores e as alternativas consideradas.

## Versão retomada

- Estúdio e sala em superfícies monocromáticas. Instrument Sans e Spline Sans Mono são servidas localmente. O lettering da SUNSE7 mantém a Barlow Condensed e o botão do Google mantém a identidade do provedor.
- Acervo tabular com versão, duração e ações, forma de onda expandida com uma superfície de busca, e fluxo de convite com stepper e resumo lateral.
- O ícone de reprodução usa a folha de estilos do estúdio. Isso mantém as regras existentes da política de conteúdo e evita que o navegador descarte o estilo do ícone.

## Capturas do aplicativo

| Superfície | Desktop | Mobile |
|---|---|---|
| Biblioteca | [1366 px](monocromatico/depois-biblioteca-1366.png) | [390 px](monocromatico/depois-biblioteca-390.png) |
| Player do estúdio | [1366 px](monocromatico/depois-player-1366.png) | [390 px](monocromatico/depois-player-390.png) |
| Modalidades do convite | [1366 px](monocromatico/depois-convite-access-1366.png) | [390 px](monocromatico/depois-convite-access-390.png) |
| Sala SUNSE7 | [1366 px](monocromatico/depois-sala-1366.png) | [390 px](monocromatico/depois-sala-390.png) |

## Validação

O teste integrado roda no projeto Docker de homologação com volumes próprios. As capturas usam dados sintéticos. O axe-core não sinalizou violações automatizadas na biblioteca, na etapa de revisão e na sala autorizada nas duas larguras capturadas. A validação manual em Safari/iOS e as integrações reais com Google e Resend permanecem registradas no [roadmap](../roadmap.md).

Passaram oito testes Python, 16 testes do Worker e sete cenários do Playwright no Edge. O TypeScript da sala e o build do Vite também passaram. O cenário de ponta a ponta confirmou importação, reprodução, convite, retomada, rastreamento e revogação. O teste de largura cobriu as seis resoluções do briefing.
