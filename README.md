# OpenWaves

Estúdio para organizar gravações, comparar versões, compartilhar áudio com acesso controlado e rastrear cópias distribuídas. O OpenWaves pode usar a identidade visual de cada projeto. A instalação da SUNSE7 usa o [Studio](https://openwaves.sunse7.com.br/) para administração e a [página de convites](https://play.sunse7.com.br/) para ouvintes.

## O que você pode fazer

| Para | Onde ir |
| --- | --- |
| Importar uma gravação, enviar versões e escolher a principal | **Faixas** |
| Ouvir e comparar mixes no mesmo ponto da faixa | **Player do Studio** |
| Enviar uma faixa ou playlist com acesso controlado | **Compartilhamentos** |
| Gerar um WAV com uma marca exclusiva para um estúdio, plataforma ou parceiro | **Faixas → ⋯ → Gerar cópia rastreável** |
| Analisar um arquivo suspeito ou baixar novamente uma cópia | **Rastreamento** |

### Convites privados

Compartilhe pelo menu da faixa ou da playlist, ou crie um convite em **Compartilhamentos**. Escolha o destinatário, a modalidade de acesso, a validade e os limites de reprodução e de sessão. O Studio valida a marca de cada áudio antes da publicação.

- **Link e código do convite** são duas formas de abrir o mesmo convite. Quem recebeu o link pode abri-lo diretamente.
- **Código fixo** funciona como senha quando essa modalidade está ativa. Envie-o por um canal separado.
- **Código por e-mail** e **conta Google** verificam o endereço cadastrado para o convite.

O Studio permite recuperar o link, consultar a atividade e revogar o acesso. A prévia administrativa usa o player do Studio e preserva a cota do convite.

### Cópias rastreáveis

1. Importe o áudio ou abra uma faixa existente. No menu **⋯**, escolha **Gerar cópia rastreável**.
2. Selecione a versão, informe o destino e baixe o WAV. Gere uma cópia para cada destino, como SoundCloud ou um estúdio parceiro. O original fica na biblioteca.
3. Se encontrar uma gravação suspeita, envie o arquivo em **Rastreamento → Analisar arquivo**. Quando a marca é reconhecida, o Studio indica a faixa, a versão, o destino e a data em que a cópia foi gerada.

Uma correspondência identifica a cópia distribuída. Identificar quem a publicou exige outras evidências. O processamento do áudio pode tornar o resultado inconclusivo. Os testes de compressão do projeto usam conversões locais.

## Rodar localmente

Clone o repositório e abra a pasta do projeto.

```bash
git clone https://github.com/lucns7b/openwaves.git
cd openwaves
```

**Windows com WSL2 e Docker no Ubuntu**

```powershell
./scripts/start.ps1
```

**Linux com Docker Compose**

```bash
sh scripts/start.sh
```

Abra o [Studio local](http://localhost:8765/) ou a [entrada de ouvintes](http://localhost:8787/). Para obter a credencial administrativa local, rode no mesmo ambiente do Docker:

```bash
docker compose exec -T studio cat /data/admin-login.txt
```

No Windows, prefixe o comando com `wsl --`. A credencial é privada. Mantenha a porta local do Studio restrita ao loopback. Os originais, as chaves e os dados administrativos ficam em volumes do Docker. Use `docker compose stop` para pausar os serviços e manter os volumes.

Para configurar Google, Resend, Cloudflare Access ou o domínio dos ouvintes, siga o [guia de deploy](docs/deploy.md). Para testar o envio de códigos em desenvolvimento, use a [caixa de teste local](docs/deploy.md#teste-local-de-e-mail). O [guia de backup e recuperação](docs/backup.md) cobre os dados do Studio e da distribuição.

## Desenvolvimento

O Studio usa Python e SQLite, com FFmpeg e audiowmark para processamento. A interface dos ouvintes usa React e HLS. O Worker usa Hono, D1 e R2 privado. Veja a [arquitetura](docs/architecture.md).

Com Node 24 LTS, Python 3.11 ou superior e os serviços Docker Compose em execução:

```bash
npm ci
npm run check
npm run build
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
npx playwright install chromium
npm run test:browser
```

Use uma instância de desenvolvimento para rodar o Playwright. Os testes criam áudio e registros sintéticos. Para testar com o Edge instalado, configure `OPENWAVES_BROWSER_CHANNEL=msedge`.

- [Histórico de alterações](CHANGELOG.md)
- [Segurança e privacidade](docs/security.md)
- [Benchmark de áudio](docs/benchmark.md)
- [Licenças de dependências e ativos](docs/licenses.md)
