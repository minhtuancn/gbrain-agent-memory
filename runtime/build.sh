#!/usr/bin/env bash
set -euo pipefail
: "${VERSION:?}" "${IMAGE:?}" "${RUNNER_TEMP:?}"
mkdir "$RUNNER_TEMP/gbrain-assets"
gh release download "v$VERSION" --repo garrytan/gbrain --pattern gbrain-linux-x64.tar.xz --pattern SHA256SUMS --dir "$RUNNER_TEMP/gbrain-assets"
HASH=$(python3 runtime/prepare-release.py prepare "$RUNNER_TEMP/gbrain-assets" "$RUNNER_TEMP/gbrain-context")
if [[ -n "${EXPECTED_ARCHIVE_SHA256:-}" ]]; then
  test "$HASH" = "$EXPECTED_ARCHIVE_SHA256"
fi
cp runtime/Dockerfile "$RUNNER_TEMP/gbrain-context/Dockerfile"
docker build --platform linux/amd64 --build-arg "GBRAIN_VERSION=$VERSION" --build-arg "GBRAIN_ARCHIVE_SHA256=$HASH" -t "$IMAGE:$VERSION" "$RUNNER_TEMP/gbrain-context"
test "$(docker run --rm --network none --entrypoint /usr/local/bin/gbrain "$IMAGE:$VERSION" --version)" = "gbrain $VERSION"
test "$(docker run --rm --network none --entrypoint id "$IMAGE:$VERSION" -u)" = "10001"
