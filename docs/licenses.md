# Licenças de dependências

| Componente | Licença |
|---|---|
| audiowmark 0.6.5 | GNU GPL v3 · consulte COPYING e os cabeçalhos do release |
| FFmpeg/FFprobe Debian Trixie | O build da distribuição com `--enable-gpl` inclui componentes GPL, além de componentes LGPL e de outras licenças |
| HLS.js | Apache-2.0 |
| WaveSurfer.js, React, Vite, Vitest, Hono, Tailwind CSS | MIT |
| Playwright, TypeScript | Apache-2.0 |
| Wrangler, Miniflare | MIT |
| Barlow Condensed e DM Sans | SIL Open Font License 1.1, com licenças junto das fontes |
| IBM Plex Sans e IBM Plex Mono | SIL Open Font License 1.1, com licenças em `studio/static/fonts` |
| Instrument Sans e Spline Sans Mono | SIL Open Font License 1.1, com licenças nas pastas locais de fontes da sala e do estúdio |
| JOSE | MIT |
| Python | PSF License e licenças de componentes da distribuição |
| PulseAudio, usado no benchmark | LGPL-2.1-or-later na maior parte dos componentes, com exceções nos avisos do pacote |

O estúdio invoca audiowmark, FFmpeg e FFprobe como processos independentes. Preserve os avisos e, se distribuir os binários ou imagens, forneça os materiais de código-fonte correspondentes exigidos pelas licenças aplicáveis. Consulte `ffmpeg -buildconf`, `/usr/share/doc/ffmpeg/copyright` e os avisos de cada versão usada. Um serviço comercial pode exigir avaliação específica de redistribuição do Docker, codecs e localidades atendidas. [audiowmark](https://github.com/swesterfeld/audiowmark) · [Licenciamento FFmpeg](https://ffmpeg.org/legal.html)
