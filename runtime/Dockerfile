FROM debian:bookworm-slim
ARG GBRAIN_VERSION
ARG GBRAIN_ARCHIVE_SHA256
LABEL org.opencontainers.image.title="GBrain runtime" org.opencontainers.image.source="https://github.com/minhtuancn/gbrain-agent-memory" org.opencontainers.image.version="$GBRAIN_VERSION" io.gbrain.archive.sha256="$GBRAIN_ARCHIVE_SHA256"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git tini xz-utils libstdc++6 && rm -rf /var/lib/apt/lists/* && useradd --uid 10001 --create-home --home-dir /brain brain
COPY --chmod=0755 gbrain /usr/local/bin/gbrain
USER 10001:10001
WORKDIR /brain
ENV HOME=/brain GBRAIN_HOME=/brain
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["gbrain","--version"]
