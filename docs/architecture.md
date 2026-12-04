# Arquitetura

```mermaid
flowchart LR
    A["Estúdio local · Python / SQLite"] --> B["audiowmark e FFmpeg"]
    B --> A
    A -->|"HLS marcado e metadados"| W["Worker · Hono"]
    A -->|"Download autenticado"| C["Cópia WAV por destino"]
    W --> D["D1 · autorização, quotas e eventos"]
    W --> R["R2 Standard privado"]
    W --> E["Resend · OTP"]
    O["Ouvinte · React / WaveSurfer / HLS"] --> W
```

O SQLite do estúdio contém o catálogo de faixas, versões, playlists, destinatários e registros de marcação. Cada original fica no armazenamento privado com SHA-256, título, descrição, data, duração e picos para a forma de onda. O FFmpeg limita protocolos e formatos aceitos e decodifica mono ou estéreo para PCM a 48 kHz. O processo aceita até 30 minutos e 512 MiB por arquivo.

O estúdio usa HMAC-SHA256 com um segredo exclusivo para derivar um identificador forense de 128 bits por versão e compartilhamento. Uma chave independente controla o audiowmark. A interface de marcação aceita outro provedor com operações de incorporação e leitura. O FFmpeg codifica AAC-LC a 192 kb/s em segmentos MPEG-TS de seis segundos. A cópia decodificada do manifesto precisa produzir o identificador esperado. Os objetos são enviados por uma API protegida, com um registro de conteúdo validado em D1 antes de a coleção ficar disponível.

Cópias rastreáveis em WAV usam um identificador distinto dos convites e são verificadas antes do download. O Studio registra a marca, a versão, o destino, a data e o SHA-256 do WAV. A análise de um arquivo consulta os registros de convites e de cópias; os WAVs para download ficam no armazenamento privado do Studio.

O link usa um identificador público no caminho e um segredo no fragmento. A SPA remove o fragmento da barra de endereços e o mantém em memória durante a autenticação. A sessão fica em cookie HttpOnly com escopo do host. Ela expira pelo menor prazo entre duração configurada e validade do convite. O backend limita sessões de navegador por compartilhamento. Abas com o mesmo cookie usam a mesma sessão.

Ao iniciar uma faixa, uma instrução SQLite cria ou recupera uma autorização vinculada à faixa e à sessão. Um trigger contabiliza novas autorizações na mesma transação. Pausa, atualização e retomada usam a autorização existente. O comando de nova reprodução após o final inclui o identificador anterior e é idempotente em requisições simultâneas. O player guarda a posição em armazenamento de sessão e autoriza novamente o acesso ao carregar ou retomar. O painel pode desativar a busca. Nesse caso, o Worker permite acesso à sequência de segmentos já alcançada e ao próximo segmento.

Cada manifesto e segmento passa por controles de sessão, associação à faixa e ao compartilhamento, validade e revogação. O navegador usa HLS nativo quando disponível e HLS.js com MSE nos demais navegadores compatíveis. As formas de onda são carregadas como picos já calculados. O app usa um catálogo único. Uma expansão SaaS exigirá criar isolamento de workspace no banco, na autorização e nos objetos, além de separar identidade, cobrança e operação dos administradores.

## Limites operacionais

Os limites internos padrão permitem reservar até 1 GiB de objetos R2 e contabilizam até 100 mil operações de mídia por mês UTC. D1 guarda a contabilidade dos bytes. A segunda quota cobre uploads e leituras HLS. Operações atingidas pelo teto recebem erro temporário e novas publicações são bloqueadas. O painel de configurações mostra os contadores. As requisições negadas de autenticação e outras consultas D1 também usam recursos do provedor. Franquias, alertas e faturamento são controlados por cada provedor. [Workers](https://developers.cloudflare.com/workers/platform/pricing/) · [D1](https://developers.cloudflare.com/d1/platform/pricing/) · [R2](https://developers.cloudflare.com/r2/pricing/) · [Resend](https://resend.com/pricing)
