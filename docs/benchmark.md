# Benchmark de marca d’água

Executado no Ubuntu 26.04 via WSL2 e Docker, com audiowmark 0.6.5, FFmpeg 7.1.5 e PulseAudio 17.0. O teste usou áudio sintético estéreo de 82 segundos, com acordes percussivos e ruído rosa modulado. Foram geradas duas cópias do mesmo sinal, com identificadores distintos e chaves descartáveis.

| Caso | Resultado observado |
|---|---|
| PCM marcado, força 10 | Identificador recuperado |
| HLS AAC-LC 192 kb/s, duas cópias distintas | O identificador esperado foi recuperado em cada cópia |
| MP3 96 e 160 kb/s, AAC-LC 96 e 256 kb/s | Identificador recuperado nos quatro casos |
| Reamostragem a 44,1 kHz, normalização a −16 LUFS, mono e EQ de +4 dB em 2 kHz | Identificador recuperado nos quatro casos |
| Recortes de 60 s e 8 s deste sinal | Identificador recuperado nos dois trechos |
| Aceleração de 3%, busca comum | **Falhou**. Nenhum identificador registrado recuperado |
| Aceleração de 3%, busca de velocidade | Identificador recuperado |
| Forças 5 e 15, AAC-LC 192 kb/s | Identificador recuperado nos dois casos |
| Captura digital no monitor PulseAudio, 48 kHz, PCM de 16 bits | Identificador recuperado |
| Três controles sem marca, incluindo AAC 96 kb/s | 0 correspondências com os identificadores registrados |

O conjunto contém **21 casos**. Dos 18 casos marcados, 17 recuperaram a associação esperada. O controle sem marca é uma amostra de três casos. Essa amostra mede condições específicas do experimento. A duração necessária varia com o conteúdo, o trecho e a intensidade. A captura digital foi feita no monitor de um dispositivo virtual. Os resultados brutos e os hashes estão no [JSON da execução](benchmark/results.json).

## Comparação auditiva

As três amostras compartilham os mesmos 12 segundos a partir de 10 s. A e B são FLAC e antecedem a codificação AAC. O residual é B menos A, em fase, canal por canal, sem ganho e antes de qualquer equalização.

- [A · original sintético](benchmark/A-original.flac)
- [B · cópia sintética marcada, força 10](benchmark/B-marcado.flac)
- [Residual B menos A](benchmark/residual-B-menos-A.flac)

| Amostra | Nível médio (dBFS) | Pico (dBFS) |
|---|---:|---:|
| A | −21,4 | −5,6 |
| B | −21,4 | −5,5 |
| B menos A | −51,2 | −34,3 |

O residual ficou 29,8 dB abaixo do nível médio da amostra original nesse trecho. A avaliação perceptual exige escuta. O projeto usa força 10 em produção e valida o HLS depois da codificação antes de publicar cada cópia.

## Reproduzir

```bash
docker compose run --build --rm --no-deps studio python3 -m audio.proof
docker compose --profile benchmark run --build --rm --no-deps benchmark \
  python3 -m audio.benchmark /bench/nova-execucao
```

O benchmark usa a pasta `/bench` do volume Docker. Cada execução precisa de um subdiretório vazio. O processo salva as amostras e o JSON com resultados brutos. O comando de prova gera uma faixa sintética e confirma a identificação após AAC/HLS.
