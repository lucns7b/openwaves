# Implantação na Cloudflare

O repositório inclui IDs de desenvolvimento. Execute provisão e deploy apenas quando a conta, o domínio e o uso externo estiverem aprovados. Os comandos desta página operam em recursos reais. A interface do estúdio permanece local.

1. Confirme Workers Free, D1 Free, R2 Standard e Resend Free. R2 usa faturamento por consumo acima da franquia Standard. Verifique disponibilidade e alertas na conta. ([Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/), [Resend](https://resend.com/pricing))
2. Instale com `npm ci`. Use a CLI instalada no projeto. Autentique-se com `npx wrangler login` ou credencial da conta provisionada fora do repositório. ([Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/))
3. Crie D1 com `npx wrangler d1 create openwaves` e o bucket com `npx wrangler r2 bucket create openwaves-private`. Substitua o ID de D1 em `wrangler.jsonc`. Confirme classe Standard e mantenha acesso público ao bucket desabilitado. ([R2](https://developers.cloudflare.com/r2/), [D1](https://developers.cloudflare.com/d1/))
4. Defina uma rota HTTPS em domínio de sua conta. Mantenha `workers_dev` e `preview_urls` desativados se usar domínio próprio. Ajuste `MAIL_FROM` para o remetente verificado. O modo local `DEV_MAIL` fica ausente da configuração remota.
5. Configure `ADMIN_TOKEN`, `AUTH_SECRET` e `RESEND_API_KEY` com `npx wrangler secret put NOME`. Gere dois segredos aleatórios e independentes para o Worker. Guarde as cópias em um cofre. A chave Resend deve ter permissão de envio no domínio verificado. ([Resend](https://resend.com/docs))
6. Execute `npm run check`, `npm run build`, `npm test` e `npx wrangler deploy --dry-run`. Aplique a migração com `npx wrangler d1 migrations apply DB --remote`. Execute `npx wrangler deploy` quando autorizado.
7. Configure o estúdio local com `OPENWAVES_CLOUD_URL` e `OPENWAVES_LISTENER_URL` apontando ao domínio HTTPS do Worker. Para `OPENWAVES_ADMIN_TOKEN_FILE`, monte um arquivo de leitura com o mesmo segredo administrativo, fora de OneDrive. Em Compose, use uma configuração local de override ou execute apenas o estúdio com o volume privado e essas variáveis. Valide primeiro com dados sintéticos.

A rota administrativa verifica uma credencial Bearer longa e independente. Guarde o arquivo de credencial apenas no host autorizado. Preserve o segredo de autenticação durante recuperações para manter convites emitidos. Para invalidar todos os convites existentes, rotacione esse segredo e reemita os links.

A sala entrega o conteúdo ao ouvinte mesmo quando o estúdio estiver desligado. Para atualizar o branding da página, altere `web/brand.ts` e a imagem da sala antes do build. O nome mostrado no estúdio pode ser alterado nas configurações.

Para habilitar convites com Google, siga a configuração do [login com Google](google-oauth.md).

## Teste local de e-mail

O ambiente Compose de desenvolvimento usa uma caixa de teste dentro do Worker. Solicite um código na página do convite e use o identificador administrativo do compartilhamento obtido do estado autenticado do Studio.

```bash
docker compose exec -T worker node -e '
const id = process.argv[1];
const token = require("node:fs").readFileSync("/bridge/admin-token", "utf8").trim();
fetch("http://127.0.0.1:8787/api/admin/shares/" + encodeURIComponent(id) + "/dev-mail", {
  headers: { Authorization: "Bearer " + token }
}).then(async response => {
  if (!response.ok) process.exitCode = 1;
  else console.log((await response.json()).code);
})' ID_DO_COMPARTILHAMENTO
```

## Sala via túnel WSL

Para servir a sala a partir de um host com Docker e cloudflared, use o projeto Compose separado:

```bash
docker compose -p openwaves-tunnel -f compose.yaml -f compose.tunnel.yml up -d --build --wait
```

O conector no WSL encaminha `play.sunse7.com.br` para `http://127.0.0.1:18887`, preservando o hostname público. Esse endereço recebe o tráfego em um proxy que valida a origem HTTPS antes de encaminhar ao Worker. Mantenha `/api/admin` fora do ingresso público. O Studio deste projeto fica em `http://localhost:18865` e usa volumes próprios. O host precisa permanecer ligado, com WSL, Docker e o conector ativos.

No WSL, configure as variáveis abaixo em `~/.config/openwaves/tunnel.env`, com permissão `0600`, e recrie o serviço `worker` do projeto `openwaves-tunnel`. Esse arquivo é lido pelo Compose e deve permanecer fora do repositório.

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
RESEND_API_KEY=
MAIL_FROM="OpenWaves <acesso@notificacoes.sunse7.com.br>"
```

Cadastre `https://play.sunse7.com.br/api/rooms/google/callback` no cliente OAuth de produção. O remetente precisa usar o domínio verificado no Resend. A caixa de teste é desativada nesse modo.

### Studio remoto

Proteja `openwaves.sunse7.com.br` com um aplicativo do Cloudflare Access. Selecione Google como provedor e autorize os e-mails individuais dos administradores. Cadastre o retorno OAuth da equipe do Cloudflare Access no Google além do retorno dos convites. Use a [documentação do Cloudflare para configurar o provedor Google](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/).

No túnel, encaminhe somente o hostname do Studio para `http://127.0.0.1:18889`, preservando o hostname. Configure os valores abaixo no arquivo privado `tunnel.env` e recrie os serviços. O proxy valida o JWT e o e-mail em cada requisição. O acesso local pelo Studio na porta `18865` continua disponível.

```dotenv
OPENWAVES_STUDIO_ACCESS_ISSUER=
OPENWAVES_STUDIO_ACCESS_AUD=
OPENWAVES_STUDIO_ACCESS_EMAILS=
```

### Histórico de acesso

Para registrar IP e localização aproximada no modo túnel, configure `OPENWAVES_AUDIT_EDGE_PROOF` no arquivo privado. Use uma regra de transformação de requisição do Cloudflare limitada a `play.sunse7.com.br/api/rooms/` para substituir `x-openwaves-edge-proof` pelo mesmo valor, `x-openwaves-edge-country` por `ip.src.country` e `x-openwaves-edge-region` por `ip.src.region_code`.

O IP fica disponível por sete dias por padrão. Use `AUDIT_IP_RETENTION_DAYS` para ajustar esse prazo ou definir `0` para desativar o registro de IP. O tempo mostrado no Histórico é estimado a partir dos eventos do player.
