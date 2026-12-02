# OpenWaves — Fase 1: Direção Artística e Proposta Visual

> [!NOTE]
> Este documento consolida a auditoria visual da aplicação atual (executada em `localhost:8765` e `localhost:8787` na branch `redesign/ui-only` com dados sintéticos), a pesquisa de referências, a seleção tipográfica testada em Chromium e os mockups de aprovação antes de qualquer alteração no código de produção.

---

## 1. Auditoria visual da interface atual

A inspeção ao vivo e os screenshots de referência revelam quatro problemas centrais na experiência atual:

1. **Quebra da identidade monocromática SUNSE7**: Tanto o Estúdio (`#101412`, `#181e1b`, `#b7e4cc`) quanto a Sala de Escuta (`#141612`, `#1c1f18`, `#d3e6c1`, `#ffe0ba`) aplicam tons esverdeados e âmbar pastéis que diluem a identidade preto e branco da banda.
2. **Player tratado como acessório secundário**:
   - No Estúdio, o player expandido exibe **duas barras de busca simultâneas** (a waveform e um `<input type="range">` redundante logo abaixo), botão `"Som"` em caixa rígida e controles desalinhados.
   - Na Sala de Escuta, a waveform tem barras espessas com linha central pesada e o botão `Reproduzir` em bloco verde arredondado domina visualmente enquanto a lista de faixas fica parcialmente cortada em `1366 × 768`.
3. **Biblioteca e Compartilhamento com aparência genérica**:
   - A biblioteca usa linhas com botões redondos (`▶`) e ações repetidas lado a lado, sem estrutura tabular ou alinhamento escaneável de índice, versão e duração.
   - O fluxo de compartilhamento usa modal com bordas muito arredondadas (`14px`), cards grandes para seleção de versão/modalidade e, ao expandir *"Ajustar validade e limites"* em `1366 × 768`, comprime a área útil e força rolagem.
4. **Inconsistência tipográfica e excesso de micro-enfeites**: O Estúdio usa `IBM Plex Sans`/`Mono`, a Sala usa `DM Sans`/`Barlow Condensed`/mono do sistema, e há contrastes irregulares no mobile (`390 × 844`), onde o timecode quebra para uma segunda linha sob o volume.

### Estado atual (Antes — dados sintéticos)

````carousel
![Estúdio atual — Biblioteca](before-studio-library.png)
<!-- slide -->
![Estúdio atual — Player expandido com busca duplicada](before-studio-player.png)
<!-- slide -->
![Compartilhamento atual — Passo 3 em 1366x768](before-studio-share-step3.png)
<!-- slide -->
![Sala de escuta atual — Desktop e Mobile](before-room-listening.png)
````

---

## 2. Síntese de referências e conceito editorial

- **Samply (`samply.app`)**: Waveform de alta definição com barras finas, contraste direto entre trecho reproduzido e restante, scrubbing fluido com timecode contextual e estética darkroom centrada na escuta crítica.
- **DISCO (`disco.ac`)**: Lista de faixas tabular e densa na medida certa, onde título, versão, duração e ações são lidos em milissegundos sem cards redundantes.
- **Ableton & Teenage Engineering**: Disciplina modular com divisórias `1px` nítidas, raios curtos (`0–2px`), controles táteis de transporte e dados técnicos em monoespaçada tabular.
- **Bandcamp & Linear**: Ritmo editorial no uso do espaço negativo, hierarquia tipográfica por escala e contraste, e zero ruído visual decorativo.

---

## 3. Sistema cromático estritamente acromático

Nenhum matiz cromático (verde, azul, roxo, laranja) será utilizado na aplicação. Todo destaque, seleção, foco e estado ocorre por luminância, contraste invertido, bordas `1px` e tipografia:

| Token | Hex | Aplicação |
| --- | --- | --- |
| `--bg-deep` | `#080808` | Rail lateral, piso da waveform, texto invertido sobre branco |
| `--bg` | `#101010` | Fundo principal (Estúdio e Sala de Escuta) |
| `--surface` | `#181818` | Linhas ativas, hover sutil, resumo contextual, header de tabela |
| `--elevated` | `#222222` | Dropdowns abertos, modais sobrepostos, estados pressionados |
| `--rule` | `#2A2A2A` | Divisórias horizontais/verticais discretas `1px` |
| `--rule-strong` | `#404040` | Bordas de campos, controles secundários e moldura do modal |
| `--muted` | `#8E8E8E` | Cabeçalhos técnicos, rótulos de coluna, metadados terciários |
| `--text-dim` | `#A3A3A3` | Subtítulos, descrições, porção não reproduzida do áudio |
| `--text` | `#F5F5F5` | Texto principal e controles ativos |
| `--white` | `#FFFFFF` | Ação primária (fundo branco / texto `#080808`), waveform reproduzida, playhead e anel de foco |

> [!IMPORTANT]
> **Estados de alerta, erro e sucesso**: comunicados por prefixo textual explícito, iconografia linear (`1.5px`) e borda lateral branca/cinza de `2px` sobre `#181818` — nunca por vermelho, verde ou âmbar. A única exceção preservada é o ícone oficial do botão *"Entrar com Google"* caso seja necessário manter conformidade visual da marca Google, ou em monocromia caso prefira total pureza acromática.

---

## 4. Avaliação e escolha tipográfica (Máximo 2 famílias)

Avaliamos cinco combinações renderizadas no Chromium com textos reais em português e diacrílicos (`Estúdio`, `Horizonte de Sal`, `Reproduções`, `01:42 / 03:34`):

1. **Instrument Sans + Spline Sans Mono (Recomendada)**:
   - **Instrument Sans** (400, 500, 600, 700): Neo-grotesca contemporânea de arquitetura precisa, excelente rendimento em `12px–40px`, sem o aspecto corporativo do IBM Plex nem a suavidade genérica do DM Sans.
   - **Spline Sans Mono** (400, 500): Monoespaçada técnica de leitura imediata para índices (`01`), durações (`03:34`), réguas de waveform, códigos e hashes SHA-256, com `tabular-nums`.
   - **Preservação SUNSE7**: O wordmark gráfico existente `SUNSE7` (em `Barlow Condensed` sobre a capa/header da banda) permanece preservado como elemento de identidade da banda, sem criar logotipo novo.

> [!WARNING]
> **Nota técnica sobre fontes no Estúdio (`studio/server.py`)**: O servidor Python local lista explicitamente apenas os 3 caminhos `/fonts/ibm-plex-*.woff2` na rota de arquivos estáticos (`studio/server.py`, linhas 192–193), e a CSP (`default-src 'self'`) bloqueia fontes externas ou `data:`.
> Para aplicar **Instrument Sans + Spline Sans Mono** tanto na Sala de Escuta quanto no Estúdio, há duas alternativas para sua decisão:
> - **Opção A (Recomendada)**: Autorizar apenas a inclusão das novas entradas `.woff2` self-hosted na lista de estáticos de `studio/server.py` (sem alterar API, lógica ou segurança), unificando 100% Estúdio e Sala.
> - **Opção B**: Manter `studio/server.py` 100% intocado — aplicando `Instrument Sans + Spline Sans Mono` na Sala de Escuta (`web/` + `public/fonts/`) e mantendo `IBM Plex Sans + IBM Plex Mono` no Estúdio (ou unificando ambos em `IBM Plex Sans + IBM Plex Mono`).

---

## 5. Mockups das telas principais (Aprovação Fase 1)

### 5.1 Estúdio — Biblioteca tabular + Player expandido integrado
- Rail lateral enxuto (`220px`) em `#080808` com indicador vertical `2px` branco no item ativo.
- Biblioteca estruturada como tabela editorial (`#`, `TÍTULO`, `VERSÃO PRINCIPAL`, `DURAÇÃO`, `AÇÕES`), substituindo cards/botões circulares.
- Player ancorado na base com **superfície única de waveform** (removendo o slider redundante), barra de progresso monocromática (`#FFFFFF` vs `#3D3D3D`), playhead vertical `1.5px`, tooltip contextual (`02:25`) e troca instantânea de versão no dock.

![Mockup — Estúdio: Biblioteca e Player Expandido](mockup-studio-library-player.png)

---

### 5.2 Fluxo de compartilhamento (1366 × 768 sem rolagem excessiva)
- Stepper horizontal contínuo em barra superior (`01 Conteúdo` → `04 Revisão`) + breadcrumb de localização.
- Matriz compacta `2×2` para modalidade de acesso com seleção por borda `#FFFFFF` e preenchimento `#181818`.
- Campos de validade, limite de reproduções, sessões e duração acomodados em grade `2×2` junto ao resumo contextual lateral (`Resumo do convite`), cabendo confortavelmente em `1366 × 768` com botões `Voltar` e `Continuar` fixos e consistentes.

![Mockup — Fluxo de Compartilhamento em 1366x768](mockup-studio-share-flow.png)

---

### 5.3 Sala de Escuta SUNSE7 — Desktop (1366 × 768) e Mobile (390 × 844)
- Composição assimétrica editorial: capa P&B da SUNSE7 à esquerda com bloco discreto *"Sobre seu acesso"* (sem excesso de cadeados ou banners de alerta); palco de escuta à direita com título, waveform ampla de alto contraste, transporte equilibrado e **lista de faixas visível já na primeira dobra em `1366 × 768`**.
- No mobile (`390 × 844`), o transporte e o timecode `01:42 / 03:34` alinham-se na mesma linha sem quebras acidentais, mantendo waveform e tracklist imediatamente acessíveis.

````carousel
![Mockup — Sala de Escuta Desktop (1366x768)](mockup-listening-room-desktop.png)
<!-- slide -->
![Mockup — Sala de Escuta Mobile (390x844)](mockup-listening-room-mobile.png)
````

---

## Decisões para aprovação antes da Fase 2

1. **Direção visual e composição** dos 4 mockups acima (Biblioteca + Player, Fluxo de Compartilhamento e Sala de Escuta Desktop/Mobile).
2. **Tipografia no Estúdio**: confirmar entre **Opção A** (liberar os novos `.woff2` na lista de estáticos de `studio/server.py` para usar `Instrument Sans + Spline Sans Mono` em toda a plataforma) ou **Opção B** (`studio/server.py` intocado).
3. **Ícone do Google na Sala de Escuta**: manter o símbolo colorido padrão do Google no botão *"Entrar com Google"* ou convertê-lo para monocromático?
