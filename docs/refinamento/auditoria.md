# Auditoria de produto e baseline

## Método e recuperação

O Edge foi aberto através do Playwright em 1366 × 768 e 390 × 844. As capturas mostram dados sintéticos interceptados no navegador. Foram visitados biblioteca, importação, convite, destinatários, histórico, rastreamento, configurações e sala autorizada. O baseline executou 7 testes Python e 11 testes do Worker. O backup do estúdio foi gravado no volume privado em `/data/backups/before-refinement-20261201T004536Z.zip`. O código anterior às mudanças foi registrado no commit `7a2ef27`.

## Evidências e prioridades

| Prioridade | Evidência | Decisão |
|---|---|---|
| P0 | [Sala no celular](capturas/antes-sala-390.png). A capa, a identificação e a waveform dividem a hierarquia. A autorização e o tempo de reprodução precisam ser compreensíveis. | A faixa e a waveform ganham área própria, com régua e busca nas faixas que permitem. |
| P0 | [Convite no desktop](capturas/antes-convite-1366.png). Conteúdo, destinatário, modalidade e controles avançados aparecem juntos. | Selecionar conteúdo, destinatário, acesso e revisar em etapas com retorno que preserva valores. |
| P0 | O modelo existente contempla link, código fixo e OTP. O provedor Google não tem fluxo próprio no Worker nem representação no estúdio. | Tratar OIDC como modalidade por convite. A emissão da sessão OpenWaves mantém o controle final. |
| P1 | [Biblioteca no desktop](capturas/antes-biblioteca-1366.png). Lista clara, com uma grande distância entre título, ações e primeiras linhas. | Manter padrões de lista e título clicável. Reduzir densidade espacial e estabilizar a hierarquia de ações. |
| P1 | [Importação no celular](capturas/antes-importacao-390.png). Botões, campo de arquivo e formulário usam uma boa base customizada, com diferenças de espaçamento. | Reutilizar campo, seletor, modais e formulários. Aplicar os mesmos tokens e tornar explícita a ideia de versão. |
| P1 | [Rastreamento no desktop](capturas/antes-rastreamento-1366.png). Campos técnicos precisam de interpretação e feedback. | Explicar o que a marca identifica, o sentido de um resultado inconclusivo e quando tentar a análise de velocidade. |
| P1 | O menu usa seleção local. Faltam endereços nas seções e contexto hierárquico nos detalhes. | Adotar navegação por hash e breadcrumbs nas telas hierárquicas. Reservar o stepper às etapas. |

## Referências e critérios aplicados

- Samply e SoundCloud sugerem manter waveform e cursor como instrumentos de localização no áudio. O Spotify reforça a continuidade do áudio durante a troca de contexto. As entradas públicas de alguns desses serviços exigem JavaScript ou login para inspecionar os fluxos internos. [Samply](https://samply.app/) · [SoundCloud](https://soundcloud.com/) · [Spotify](https://open.spotify.com/)
- DISCO inspira separar catálogo de distribuição. Bandcamp inspira usar a arte como contexto da faixa. Linear informa densidade e indicação de seção. Ableton informa a leitura técnica do tempo. A composição permanece própria do OpenWaves. [DISCO](https://www.disco.ac/) · [Bandcamp](https://bandcamp.com/) · [Linear](https://linear.app/) · [Ableton](https://www.ableton.com/)
- Formulários por etapas, progresso claro, breadcrumbs de hierarquia e movimento reduzido. [NN/g](https://www.nngroup.com/articles/4-principles-reduce-cognitive-load/) · [W3C WAI](https://www.w3.org/WAI/tutorials/forms/multi-page/) · [GOV.UK](https://design-system.service.gov.uk/components/breadcrumbs/) · [USWDS](https://designsystem.digital.gov/patterns/complete-a-complex-form/progress-easily/) · [Atlassian Design](https://atlassian.design/foundations/motion) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
- IBM Plex Sans foi escolhida pela legibilidade compacta e pelo parentesco com a Plex Mono. Barlow Condensed preserva a voz editorial da SUNSE7. Public Sans foi considerada pela legibilidade institucional e Manrope pela geometria mais marcada. [IBM Plex](https://www.ibm.com/design/language/typography/typeface/) · [Barlow](https://github.com/jpt/barlow) · [Public Sans](https://github.com/uswds/public-sans) · [Manrope](https://github.com/google/fonts/tree/main/ofl/manrope)
- WaveSurfer recebe os picos pré-calculados. Os endereços alternativos fornecidos para essa documentação não responderam, e a referência oficial disponível foi usada. A sala mantém HLS e o estúdio reaproveita a prévia autenticada. [WaveSurfer](https://wavesurfer.xyz/docs/)
