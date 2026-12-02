FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS base
# Use the Debian archive snapshot to pin transitive apt dependencies as well.
RUN sed -i -e 's|http://deb.debian.org/debian-security|http://snapshot.debian.org/archive/debian-security/20261129T000000Z|' \
           -e 's|http://deb.debian.org/debian|http://snapshot.debian.org/archive/debian/20261129T000000Z|' /etc/apt/sources.list.d/debian.sources

FROM base AS build
RUN apt-get -o Acquire::Check-Valid-Until=false update && apt-get install -y --no-install-recommends \
    build-essential pkg-config curl ca-certificates zstd \
    libfftw3-dev libsndfile1-dev libgcrypt20-dev libzita-resampler-dev libmpg123-dev
WORKDIR /src
RUN curl -fsSLo release.tar.zst https://uplex.de/audiowmark/releases/audiowmark-0.6.5.tar.zst && \
    echo '12dd0232e47f29521c91d9d642183b3ca4145be61d353c4dc6d1c6cd7c388a4b  release.tar.zst' | sha256sum -c - && \
    tar xf release.tar.zst --strip-components=1 && ./configure && make -j4 && make install

FROM base AS audio-tools
RUN apt-get -o Acquire::Check-Valid-Until=false update && apt-get install -y --no-install-recommends \
    ca-certificates ffmpeg libfftw3-single3 libgcrypt20 libzita-resampler1 libsndfile1 libmpg123-0t64 python3 python3-pil && \
    rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/audiowmark /usr/local/bin/audiowmark
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN audiowmark --version && ffmpeg -version

FROM audio-tools AS benchmark
RUN apt-get -o Acquire::Check-Valid-Until=false update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils && \
    rm -rf /var/lib/apt/lists/*
COPY audio /app/audio
CMD ["python3", "-m", "audio.benchmark"]

FROM audio-tools AS studio
COPY audio /app/audio
COPY studio /app/studio
COPY public/sunse7-icon.svg /app/public/sunse7-icon.svg
CMD ["python3", "-m", "studio"]
