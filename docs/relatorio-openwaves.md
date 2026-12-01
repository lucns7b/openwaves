# OpenWaves · Relatório consolidado

**Data de referência: 30 de novembro de 2026**  
**Estado: estúdio e sala de escuta em execução local**

## Resumo executivo

O OpenWaves é um estúdio para organizar demos e distribuir faixas por convites privados. A SUNSE7 é a identidade da sala de escuta. O administrador pode importar, ouvir, organizar versões, compartilhar cópias marcadas e investigar a origem de uma cópia suspeita no estúdio. O convidado usa a sala de escuta. O fluxo de publicação, reprodução, retomada, identificação forense e revogação foi demonstrado localmente com áudio sintético.

## Estado atual

| Item | Estado conferido |
|---|---|
| Estúdio | HTTP 200 em [localhost:8765](http://localhost:8765) |
| Sala de escuta | HTTP 200 em [localhost:8787](http://localhost:8787) |
| Serviços Docker | Estúdio em execução e Worker saudável |
| Biblioteca local | 1 demo preservada, com 1 versão |
| Destinatários, convites e playlists | 0 registros em cada categoria |
| Áudio contabilizado na distribuição local | 0 bytes |

A limpeza anterior removeu 7 demos sintéticas, 7 destinatários e 7 convites de teste. A demo que não fazia parte dos testes foi preservada. Um backup local da biblioteca foi criado antes da limpeza.

A credencial fica em `/data/admin-login.txt` no contêiner do estúdio. Na última solicitação, ela foi copiada para a área de transferência do Windows. O [guia de uso](../README.md) descreve como consultá-la localmente.

## O que foi entregue

| Área | Entrega |
|---|---|
| Biblioteca | Importação de áudio com título sugerido pelo nome do arquivo, versão inicial, descrição opcional, busca por título, playlists, arquivamento e histórico de versões. |
| Escuta administrativa | O player recebe a demo recém-importada. Clicar no título ou em ▶ inicia a prévia. É possível trocar de versão, avançar na faixa, controlar volume e navegar pelo estúdio enquanto toca. A prévia MP3 fica no armazenamento privado e exige sessão do estúdio. |
| Compartilhamento | O convite abre com a versão selecionada quando iniciado na faixa ou no player. Se faltar destinatário, o estúdio encaminha ao cadastro e retorna ao convite. Validade e limites ficam em uma seção opcional. A confirmação de publicação gera o link. |
| Acesso do convidado | Convite por link individual, link com código fixo ou código por e-mail. A sala usa HLS e vincula a autorização à faixa, ao convite e à sessão. Há limites configuráveis de reproduções, sessões e validade. Retomar na mesma sessão preserva o saldo. |
| Marcação forense | Cada cópia recebe um identificador sem dados pessoais. O áudio é validado após codificação e antes de publicar. O estúdio consegue examinar um arquivo suspeito e comparar a marca com seus registros e o histórico de acesso. |
| Operação | Histórico de ações, revogação, cotas, backup e restauração da biblioteca. Inicialização local com Docker Compose e instruções separadas para Cloudflare. |

## Interface e navegação

- Menu fixo no desktop e painel lateral no celular, com seções agrupadas em **Biblioteca** e **Administração**. A seção ativa fica destacada. O painel móvel responde a teclado e volta o foco ao conteúdo ou ao botão de menu conforme a ação.
- Tela de entrada com a capa da SUNSE7. A biblioteca dá destaque às ações de importar, ouvir, compartilhar e abrir versões e detalhes.
- Seletores de versão, destinatário, modalidade e histórico no tema OpenWaves, com indicação da escolha atual, navegação por setas e fechamento com **Esc**.
- Campos de arquivo com nome do arquivo escolhido, controles próprios no player administrativo e estilos consistentes para caixas de seleção, busca, números, seções expansíveis e barras de áudio. As janelas de arquivos e calendário são fornecidas pelo sistema.

## Arquitetura e segurança

O estúdio usa Python e SQLite. FFmpeg e audiowmark processam o áudio localmente. A sala usa React com Worker Hono, D1 e R2 privado. Esses serviços de distribuição são emulados no ambiente local. Os originais, as chaves e os dados do estúdio ficam em volumes privados do Docker, fora do diretório do código no OneDrive. A prévia administrativa fica fora da distribuição e não consome reproduções de convites.

A revisão corrigiu cinco problemas prioritários:

1. **Revogação.** Um convite ativo só passa a aparecer como revogado depois da confirmação do Worker.
2. **Credenciais locais.** O estúdio bloqueia a inicialização quando as credenciais de um ambiente existente estão ausentes ou danificadas.
3. **Integridade do áudio.** O SHA-256 do original é conferido antes da geração das cópias e na restauração do backup.
4. **Consumo de e-mail.** Além dos limites por convite, há um teto conjunto configurável de 80 solicitações de código por dia UTC.
5. **Disponibilidade no Windows.** O script de inicialização mantém o WSL ativo enquanto o contêiner do estúdio estiver rodando.

Os links podem ser encaminhados pelo destinatário. Quem já recebeu o áudio pode capturá-lo, e a revogação do convite bloqueia novas requisições autorizadas. A marca identifica a cópia emitida. Atribuir responsabilidade exige outras evidências. [Relatório de segurança](security.md) · [Arquitetura](architecture.md)

## Validação registrada

| Verificação | Resultado |
|---|---|
| Rodada da revisão de segurança | 20 testes passaram: 7 do estúdio, 11 do Worker e 2 no Edge. |
| Rodada da melhoria de fluxo | 3 testes no Edge passaram, incluindo importar, ouvir pelo título, validar acesso protegido à prévia e publicar um convite. |
| Rodada dos controles visuais | 3 testes direcionados no Edge passaram. Também foram verificados reprodução, pausa, mudo, seletor de versão e largura móvel no player com áudio da biblioteca. |
| Dependências JavaScript | Na revisão, o `npm audit` retornou zero alertas conhecidos. |
| Benchmark de marca d’água | 17 correspondências em 18 cenários marcados e nenhuma correspondência em 3 controles sem marca. |

No benchmark, a busca comum falhou após aceleração de 3%. A busca específica por velocidade recuperou a marca. Os resultados são de um experimento com áudio sintético em condições documentadas. O relatório inclui as duas amostras A/B, o sinal residual e o JSON com os resultados. [Benchmark e amostras](benchmark.md)

## Pendências de produção

- A publicação na Cloudflare aguarda autorização. O empacotamento do Wrangler foi validado localmente em modo de simulação.
- A entrega real pelo Resend ainda precisa ser validada. Os testes locais usaram a caixa simulada.
- A reprodução HLS nativa em Safari/iOS ainda precisa de validação em dispositivo real. Os fluxos de navegador citados neste relatório foram verificados no Edge.

## Documentação de referência

- [Instruções de uso e execução local](../README.md)
- [Arquitetura](architecture.md)
- [Segurança](security.md)
- [Backup e recuperação](backup.md)
- [Implantação na Cloudflare](deploy.md)
- [Licenças](licenses.md)
