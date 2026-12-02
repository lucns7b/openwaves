# Roadmap de refinamento do OpenWaves

Cada fase exige evidência observável. O checkpoint é um commit local. As validações externas ficam registradas separadamente e a tag de release depende dos critérios locais obrigatórios.

| Fase | Estado | Entrega e evidência | Checkpoint |
|---|---|---|---|
| 0 · Auditoria e recuperação | Concluída | Baseline visual, backup privado do estúdio, regressão de 7 testes do estúdio e 11 do Worker. Capturas com respostas e faixas sintéticas. [Auditoria](refinamento/auditoria.md) | `7a2ef27` |
| 1 · Identidade | Concluída | Tokens, IBM Plex local e mostruário em [Componentes](http://localhost:8765/design-system). [Decisões](refinamento/validacao.md) | `9a70888`, `6bc5090` |
| 2 · Navegação | Concluída | Menu compacto, endereços de seções, breadcrumbs em demo, destinatário e convite. Back e continuidade da reprodução testados no Edge. [Capturas](refinamento/validacao.md) | `9a70888`, `7480c53` |
| 3 · Players | Concluída localmente | Waveform a partir de picos mono, expansão, busca por ponteiro e teclado, régua, continuidade, HLS autorizado e vídeo de demonstração. Safari/iOS permanece pendente. [Evidência](refinamento/validacao.md) | `9a70888`, `6bc5090`, `7480c53` |
| 4 · Sala SUNSE7 | Concluída localmente | Entrada contextualizada, identidade artística, condições do acesso, fila de faixas e estados de erro. [Comparativo](refinamento/validacao.md) | `6bc5090` |
| 5 · Compartilhamento | Concluída | Conteúdo, destinatário, acesso e revisão. Cadastro no fluxo, preservação de escolhas, publicação idempotente e cópia confirmada. [Etapas](refinamento/validacao.md) | `9a70888`, `7480c53` |
| 6 · Identidade Google | Implementada e validada localmente | Quatro modos testados. Tokens Google assinados e validados com provedor sintético nos testes. Migração conserva dados, cotas, sessões, mídia e histórico existentes. Falta uma conta real configurada. [Guia Google](google-oauth.md) | `3e4a0b8`, `9a70888`, `6bc5090` |
| 7 · Telas administrativas | Concluída | Listas, detalhes, estados vazios, orientações em rastreamento e backup. [Evidências](refinamento/validacao.md) | `9a70888` |
| 8 · Texto e movimento | Concluída | Explicações de acesso e marca, mensagens acionáveis, foco, transições e preferência de movimento reduzido. [Decisões](refinamento/validacao.md) | `9a70888`, `6bc5090` |
| 9 · Homologação | Parcialmente concluída | 8 testes Python, 16 de Worker e 7 no Edge passaram. Seis resoluções, axe-core nas telas amostradas e regressões documentadas. Validações reais de dispositivos e provedores permanecem pendentes. [Relatório](refinamento/validacao.md) | `7480c53` |
| 10 · Consolidação | Parcialmente concluída | Refinamento local, documentação, guias e changelog. A tag `v1.0.0` fica para o encerramento da homologação. [Changelog](../CHANGELOG.md) | Checkpoint documental desta revisão |

## Pendências que exigem ambiente ou autorização

- Google e Resend com credenciais reais e configuração do domínio.
- Safari/iOS real para integração HLS nativa e leitor de tela no dispositivo.
- Benchmark com música real mediante autorização de uso da demo.
- Publicação em infraestrutura externa mediante autorização.

O refinamento monocromático iniciado no Antigravity tem um [registro próprio de retomada e validação](refinamento/retomada-antigravity.md).
