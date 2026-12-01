# Validação do refinamento

## Comparativo visual

As telas usam nomes e formas de onda sintéticos. As capturas têm resolução integral do viewport.

| Tela | Antes | Depois |
|---|---|---|
| Biblioteca desktop | [1366 px](capturas/antes-biblioteca-1366.png) | [1366 px](capturas/depois-biblioteca-1366.png) |
| Biblioteca móvel | [390 px](capturas/antes-biblioteca-390.png) | [390 px](capturas/depois-biblioteca-390.png) |
| Importação | [1366 px](capturas/antes-importacao-1366.png) | [1366 px](capturas/depois-importacao-1366.png) |
| Sala SUNSE7 desktop | [1366 px](capturas/antes-sala-1366.png) | [1366 px](capturas/depois-sala-1366.png) |
| Sala SUNSE7 móvel | [390 px](capturas/antes-sala-390.png) | [390 px](capturas/depois-sala-390.png) |
| Convite | [Formulário anterior](capturas/antes-convite-1366.png) | [Conteúdo](capturas/depois-convite-content-1366.png) · [Destinatário](capturas/depois-convite-recipient-1366.png) · [Acesso](capturas/depois-convite-access-1366.png) · [Revisão](capturas/depois-convite-review-1366.png) · [Publicado](capturas/depois-convite-publicado-1366.png) |
| Rastreamento | [1366 px](capturas/antes-rastreamento-1366.png) | [1366 px](capturas/depois-rastreamento-1366.png) |

[Player expandido no estúdio](capturas/depois-player-1366.png) · [Gravação demonstrativa](capturas/demonstracao-refinamento.webm)

## Decisões de produto

- **Estúdio.** IBM Plex Sans e Mono locais. Fundo `#101412`, superfície `#181e1b`, divisória `#333e37`, texto `#eef3ee`, ação `#b7e4cc` e erro `#ffb7ab`. Intervalos de 4 a 24 px estruturam listas e formulários. Controles compactos mantêm áreas de clique visíveis e foco explícito. Transições de 115 a 180 ms respondem à preferência de movimento reduzido.
- **Sala SUNSE7.** A Barlow Condensed permanece na identidade artística. Arte, faixa e waveform se complementam. O acesso e a confidencialidade ocupam uma área própria, com ações técnicas removidas da sala.
- **Player.** Os picos existentes são carregados sem decodificar o arquivo inteiro no navegador. O estúdio toca a prévia no mesmo elemento de áudio ao expandir, navegar ou recolher. A sala continua a carregar mídia apenas após autorização. A forma de onda é mono conforme os picos atuais. Uma versão estéreo poderia ser incorporada no futuro com novos picos por canal.
- **Convite.** Conteúdo, destinatário, acesso e revisão. O formulário preserva escolhas e reduz a rolagem no desktop. Marcação e validação são acompanhadas por estado indeterminado, seguido do envio. A revisão e o resultado permitem confirmar o destinatário e as regras efetivas.
- **Identidade.** Foi escolhido OIDC direto no Worker porque a autorização é dinâmica por convite. Uma política de Cloudflare Access abrangendo toda a sala impediria entrada por link e código. A sessão da aplicação conserva a autorização e a contagem de reproduções. [Configuração Google](../google-oauth.md)

## Escopo da verificação

**Resultados:** 8 testes Python, 16 testes de Worker e 7 cenários Playwright no Edge passaram. O TypeScript e o build de produção passaram. O `npm audit` retornou zero alertas conhecidos no momento da revisão. O axe-core 4.14.1 retornou zero violações automatizadas na biblioteca, revisão do convite e sala autorizada em 390 e 1366 px.

- Matriz do Worker em Miniflare com D1/R2, quatro modos de convite, verificação sintética de tokens Google, migração com dados, sessão e contagem concorrente, revogação e isolamento.
- Matriz Python do estúdio com credenciais, restauração de backup e gravação idempotente de convite.
- Edge com Playwright em banco e buckets isolados. O cenário completo importa áudio sintético, ouve a prévia, verifica a proteção, publica, copia, abre e autentica, reproduz, retoma, investiga e revoga.
- Viewports de 360 × 800, 390 × 844, 768 × 1024, 1280 × 720, 1366 × 768 e 1920 × 1080. A verificação cobre largura do estúdio, da sala e das etapas. Em 1366 × 768 o rodapé de ações permanece acessível quando as opções avançadas exigem rolagem.
- O axe-core verificou telas selecionadas com as regras WCAG A/AA aplicáveis. Os testes automatizados cobrem foco, Escape, teclado em seletores, busca na waveform e o menu móvel. O resultado automatizado não substitui testes manuais com tecnologias assistivas.

## Regressões corrigidas durante a homologação

| Evidência | Ajuste |
|---|---|
| O nome de uma função de tela ocultava a API History global. A navegação e o encaminhamento após importação paravam. | O nome foi separado. Há testes de Back e continuidade no estúdio. |
| A política de estilos local bloqueava o layout interno da waveform. | O estúdio passa ao WaveSurfer um nonce gerado por resposta, com CSS externo permitido. |
| A sobreposição de busca ficava atrás da forma de onda e o arraste não chegava à posição final. | O controle ganhou camada própria e captura de ponteiro, mantendo o teclado. A fixture fornece requisições parciais de áudio. |
| O marcador visual de seleção entrava no nome acessível de um destinatário. | O nome da opção reflete o texto do campo. |
| Um navegador sem armazenamento de sessão podia perder o estado de faixa concluída ao alternar faixas. | O player mantém o estado em memória e solicita nova autorização no replay. |

## Validações externas

- A conta Google real e a entrega real de e-mail dependem de credenciais e configuração.
- Safari/iOS HLS nativo, VoiceOver e teclado virtual precisam de dispositivo compatível.
- O benchmark anterior usa áudio sintético. O teste com música real depende de autorização do administrador.
