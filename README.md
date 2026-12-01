# OpenWaves

Sala privada de escuta da SUNSE7 e estúdio local para organizar demos, gerar cópias individuais e investigar marcas em arquivos suspeitos. O estúdio guarda os originais e as chaves. A distribuição usa Workers, D1 e R2 privado. Depois de publicar uma cópia, o estúdio pode ser encerrado enquanto os ouvintes continuam com acesso à sala.

## Executar localmente

No Windows com WSL2 e Docker dentro do Ubuntu, execute na pasta do projeto:

```powershell
./scripts/start.ps1
```

No Linux, execute `sh scripts/start.sh`. Os serviços ficam em [Estúdio local](http://localhost:8765) e [Sala de escuta](http://localhost:8787). Os volumes Docker guardam os arquivos privados fora do código e das pastas sincronizadas. Para ler a credencial administrativa na sua sessão local:

```bash
docker compose exec -T studio cat /data/admin-login.txt
```

No Windows com Docker no Ubuntu, use `wsl -- docker compose exec -T studio cat /data/admin-login.txt`. Trate o conteúdo como uma senha. Mantenha a porta do estúdio restrita a loopback.

1. Entre no estúdio e clique em **Importar demo**. Escolha o arquivo e confirme o título sugerido. A faixa aparece no player após a importação. Para ouvi-la mais tarde, clique no título ou em ▶ na biblioteca. Use o seletor do player para comparar versões.
   A escuta administrativa gera uma prévia MP3 local, disponível apenas com sessão do estúdio. Ela não consome reproduções de convites. As prévias ficam na pasta privada `previews` e podem ser regeneradas a partir dos originais.
   Clique em **Compartilhar** na faixa ou no player para abrir o convite com aquela versão selecionada. Caso ainda não haja destinatários, o estúdio pede o cadastro e retorna ao convite.
2. Em **Compartilhamentos**, escolha o destinatário, as versões ou a playlist e a modalidade. Defina limite de reproduções, expiração, duração e concorrência das sessões. Um limite em branco significa reproduções ilimitadas.
3. Abra o rascunho e selecione **Marcar, validar e publicar**. Uma cópia que falhar na detecção após AAC/HLS fica bloqueada. Copie o link gerado. Para convites com código fixo, forneça o código ao destinatário por outro canal.
4. Abra o convite na sala e clique em **Reproduzir**. Confira o consumo em **Histórico**. Para validar revogação, revogue o compartilhamento pelo estúdio e tente retomar no navegador.
5. Em **Rastreamento**, envie uma cópia suspeita para análise local. O relatório mostra candidatos, hash e registros vinculados. A associação aponta qual cópia foi detectada.

### E-mail simulado

O ambiente local usa uma caixa de teste acessível somente com a credencial administrativa do Worker em loopback. Solicite o código na sala, copie o identificador do compartilhamento no estúdio e use o terminal local:

```bash
docker compose exec -T worker node -e '
const id = process.argv[1];
const token = require("node:fs").readFileSync("/bridge/admin-token","utf8").trim();
fetch("http://127.0.0.1:8787/api/admin/shares/"+id+"/dev-mail",
{headers:{Authorization:"Bearer "+token}}).then(async r => {
  if (!r.ok) process.exitCode = 1;
  else console.log((await r.json()).code);
})' ID_DO_COMPARTILHAMENTO
```

Para interromper os serviços e manter os dados, use `docker compose stop`.

## Verificação

As evidências do refinamento e o estado de cada fase estão no [roadmap](docs/roadmap.md). A configuração do quarto modo de convite está no [guia do Google](docs/google-oauth.md).

Use Node 24 LTS e npm com o lockfile. O projeto fixa Wrangler 4.169.1, com o Miniflare da mesma versão de runtime.

```bash
npm ci
npm run check
npm run build
npm test
python -m unittest discover -s tests -p 'test_*.py'
npx playwright install chromium
npm run test:browser
```

Os testes Playwright usam os serviços Compose ligados e criam apenas registros e áudio sintéticos no estúdio. Em Windows com Docker no WSL, o teste usa `wsl -- docker` automaticamente. Para usar o Edge instalado, configure `OPENWAVES_BROWSER_CHANNEL=msedge`. O backend roda em workerd local com D1 e R2 emulados. O benchmark usa os executáveis audiowmark, FFmpeg, FFprobe e PulseAudio dentro do Docker.

- [Arquitetura](docs/architecture.md)
- [Relatório de segurança](docs/security.md)
- [Benchmark e amostras A/B](docs/benchmark.md)
- [Deploy na Cloudflare](docs/deploy.md)
- [Backup e recuperação](docs/backup.md)
- [Licenças](docs/licenses.md)
