#!/usr/bin/env bash
set -euo pipefail
image=${1:?image name required}
# Resolve the fixed official major/minor base to its immutable digest on the hosted runner.
docker pull --platform linux/amd64 docker.io/library/python:3.12-alpine
base=$(docker image inspect docker.io/library/python:3.12-alpine --format '{{index .RepoDigests 0}}')
[[ "$base" =~ ^(docker\.io/library/)?python@sha256:[0-9a-f]{64}$ ]] || { echo "Unexpected base reference" >&2; exit 1; }
printf 'Resolved base: %s\n' "$base"
docker build --platform linux/amd64 --build-arg "PYTHON_BASE=$base" -f runtime/checker.Dockerfile -t "$image" .
# Non-root, no volumes or network, read-only root, no capabilities.
opts=(--rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --memory 64m --pids-limit 16)
docker run "${opts[@]}" "$image" python3 -c 'import os; assert os.getuid()==10001 and os.getgid()==10001'
docker run "${opts[@]}" "$image" python3 /opt/gbrain-checker/candidate-check.py --help >/dev/null
set +e
result=$(docker run "${opts[@]}" "$image" python3 /opt/gbrain-checker/candidate-check.py --current invalid)
rc=$?
set -e
[[ "$rc" == 2 && "$result" == *'"reason": "CURRENT_VERSION_UNVERIFIED"'* && "$result" == *'"status": "BLOCKED"'* ]]
