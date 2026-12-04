# Backup e recuperação

## Estúdio

Em **Configurações → Backup e recuperação → Criar backup**, gere um ZIP com o SQLite, os originais, as chaves, os registros de marcação e as cópias rastreáveis em WAV. Também é possível parar o Studio e usar `python3 -m studio backup /caminho/privado/openwaves.zip` no mesmo ambiente. No Docker, o backup do painel aparece no volume `library` sob `/data/backups`. Use `docker compose cp studio:/data/backups/NOME.zip /caminho/privado/` para guardar uma cópia em armazenamento criptografado. O ZIP contém chaves em claro e deve ficar fora de repositórios e pastas sincronizadas.

Recupere em diretório vazio e ainda inexistente com `OPENWAVES_HOME=/caminho/privado/recuperado python3 -m studio restore /caminho/privado/openwaves.zip`. No Docker, monte um novo volume e a cópia do ZIP somente para leitura, use um subdiretório novo dentro do volume como `OPENWAVES_HOME`, então aponte o estúdio recuperado ao diretório que passou pela validação. O restaurador verifica caminhos, estrutura SQLite, integridade e presença dos originais.

## Distribuição

Mantenha três cópias coordenadas, além da cópia do estúdio:

- D1. Exporte com `npx wrangler d1 export DB --remote --output /caminho/privado/d1.sql`. O histórico de Time Travel pode auxiliar na recuperação com intervalo menor. [Exportação D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- R2. Use cliente S3 com um token temporário de leitura do bucket privado para copiar os objetos mantendo o caminho `marked/<compartilhamento>/<versão>/<objeto>`. Guarde o inventário e SHA-256 da cópia. [API S3 do R2](https://developers.cloudflare.com/r2/api/s3/api/)
- Segredos. Preserve `AUTH_SECRET` em cofre. Guarde configuração e mapeamento de recursos. A credencial administrativa e a chave do Resend podem ser substituídas na recuperação.

Suspenda alterações durante o backup coordenado de D1 e R2. Para restaurar, importe o D1 em um banco novo com `npx wrangler d1 execute NOME_RESTAURADO --remote --file /caminho/privado/d1.sql` e copie os objetos para outro bucket privado com as mesmas chaves. Compare o inventário com `objects` em D1. Invalide sessões antigas antes de reativar o tráfego. Preserve revogações aplicadas após a data do backup. Verifique uma cópia sintética marcada e suas permissões antes de trocar bindings. Para uma restauração local do emulador, pare o Worker e arquive os volumes `distribution` e `bridge` junto do backup do estúdio.
