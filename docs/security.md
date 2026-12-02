# Relatório de segurança

## Escopo e fronteiras

O projeto considera ouvintes sem autorização, compartilhamento de um convite, reutilização de uma sessão no mesmo navegador, concorrência de abas, abuso de OTP e arquivos de áudio não confiáveis. Um destinatário autorizado consegue capturar o áudio disponível para reprodução. O modelo pressupõe controle do host de processamento, das credenciais do Worker e da conta Cloudflare.

| Área | Controle |
|---|---|
| Credenciais de convite, sessão e códigos | Segredos aleatórios ou derivados com HMAC, separação por finalidade, verificações em tempo constante, cookies HttpOnly, Secure e SameSite Strict |
| Força bruta e OTP | Janelas atômicas por origem e compartilhamento, código de e-mail expira em dez minutos, validação e consumo no ingresso da sessão |
| Corrida no limite de reprodução | Uma transação D1 contabiliza a autorização, com unicidade por faixa e sessão e replay idempotente |
| Acesso à mídia | D1 verifica faixa, compartilhamento, sessão, autorização, revogação, expiração e objeto a cada requisição |
| XSS e CSRF | CSP, escape de conteúdo renderizado, parâmetros SQL, origem exata em mutações de ouvintes e token CSRF no estúdio |
| Dados locais | Serviço no loopback, verificação de Host, volume privado, hash dos originais e subprocessos de mídia limitados |
| Logs e cache | Segredos no fragmento ou em corpos de requisição, no-referrer, noindex, respostas privadas sem cache e observabilidade de requisição desligada |
| Privacidade | E-mail no Worker apenas para a modalidade e-mail, trilha de eventos por recurso, janela de retenção padrão de 90 dias, identificador forense sem PII |

## Riscos residuais

O HLS protege a obtenção dos segmentos no Worker. Um ouvinte pode guardar os bytes que já recebeu, reproduzi-los novamente ou capturar o áudio do dispositivo. Revogação bloqueia as próximas requisições aceitas pelo Worker. Bytes já entregues ou em trânsito podem continuar no buffer do navegador. Busca desabilitada mantém a progressão no servidor e restringe a interface. Conteúdo já obtido permanece tecnicamente acessível ao cliente.

Sinais curtos ou modificados podem produzir ausência de correspondência. Uma marca válida identifica uma cópia. A revisão do histórico e a atribuição de responsabilidade exigem apuração independente. Perda ou exposição das chaves forenses muda a capacidade de recuperar e confiar nos sinais futuros. Rotacione o segredo administrativo e isole contas e backups conforme as instruções de recuperação.

O limite de armazenamento protege as reservas de novos objetos do aplicativo. Consulte métricas e franquias da conta para custos de utilização, tráfego negado, eventos de e-mail e consumo de outras aplicações. Em implantação comercial, reveja volumes reais e limites de CPU, D1 e Resend. Revalide no Safari/iOS antes de uso externo.

## Controles operacionais

Os envios de OTP compartilham um orçamento diário em UTC de 80 solicitações, além dos limites por convite. Configure `DAILY_EMAIL_LIMIT` como inteiro positivo para ajustar o teto. Tentativas de envio reservam cota antes de chamar o provedor.

A distribuição reserva 10% da cota mensal de operações para a API administrativa. Cada convite pode usar até um quarto da parcela disponível para transmissão. A contagem de manifestos e segmentos compartilhados usa o mês UTC e é feita em uma transação com a cota global.

Use um bucket sem domínio público e sem acesso r2.dev. Configure HTTPS no domínio do ouvinte. Gere segredos dedicados e desative a caixa simulada em produção. Preserve o host do estúdio no loopback e use exclusão de objetos após revogação quando precisar recuperar espaço. Preserve a base local e seus registros forenses de acordo com o período desejado. A retenção de eventos do Worker é configurada separadamente da retenção do estúdio. Consulte o [guia de backup](backup.md) para recuperar chaves e dados.

## Evidência local

O refinamento acrescenta o modo Google por convite. O Worker valida a assinatura, emissor e audiência do token OIDC, usa PKCE, nonce e state de uso único vinculado ao navegador, e confere o e-mail cadastrado antes de emitir uma sessão OpenWaves. O identificador do provedor é associado ao convite por HMAC. A migração preserva sessões e histórico das outras modalidades. Os cenários novos foram validados localmente em D1 com provedor sintético. [Configuração e limites da integração Google](google-oauth.md)

A revisão de autenticação, autorização por recurso e consumo de serviços externos seguiu as categorias do [OWASP API Security Project](https://owasp.org/projects/api-security-project). Foram acrescentadas regressões para revogação sem confirmação remota, credenciais locais danificadas, divergência de SHA-256 no processamento e na restauração, e limite compartilhado de e-mails. A verificação do hash compara os arquivos ao catálogo local e pressupõe a integridade do próprio catálogo.

Em 30 de novembro de 2026 passaram 10 testes de integração em workerd, D1 e R2 emulados, três testes do estúdio e dois cenários Playwright em Edge. O cenário completo passou por importação de um áudio sintético, publicação marcada, ingresso por código, reprodução, retomada sem consumo extra, correspondência forense e revogação. O build, os tipos e a validação local de empacotamento do Wrangler também passaram. O modo e-mail foi verificado com caixa simulada. Safari/iOS, entrega real pelo Resend e execução em uma conta Cloudflare ficam para a validação externa.
