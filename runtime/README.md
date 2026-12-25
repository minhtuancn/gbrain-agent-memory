# GBrain runtime image
The workflow checks the official upstream stable release, verifies its checksummed binary archive, and builds a Linux amd64 runtime. Only the default branch may publish a versioned GHCR image. No mutable latest tag or automatic production deployment.

The image runs as UID 10001 with the /brain volume contract. It contains no configuration, secrets, or memory data. Before deployment, verify the image digest, restore database and home snapshots on an isolated network, check migrations and MCP health, obtain a consistent backup, and update only the target service through the deployment platform. Retain the previous image and recovery artifacts. Never mount a Docker socket into the GBrain application or upgrade its binary in place.

## Read-only release admission

Run `python3 runtime/release-admission.py CURRENT RELEASE_JSON REGISTRY_VERSIONS_JSON` using the official upstream latest-release JSON and the GHCR package versions response. The gate rejects prereleases, non-newer versions, missing or ambiguous digests, missing notes and conservative warning signals in release notes. `ELIGIBLE_FOR_CLONE` permits an isolated restore/migration test only; it is not permission to deploy. `BLOCKED` has exit code 2 and requires review. `NO_UPDATE` exits 0 and must not deploy. This heuristic is a fail-closed first screen, not a proof of security; verify the registry manifest by digest, compatibility and upstream advisories separately. Never promote a candidate solely because this script exits 0.

## Native scheduled candidate check

`python3 runtime/candidate-check.py --health-url http://gbrain:3000/health`
(or `--current VERSION` for an offline version input) retrieves the public upstream
release. Replace the example health URL with the operator-configured GBrain
health endpoint. When the release passes the warning screen, the checker requests
an anonymous, pull-only registry token and verifies the exact version's manifest:
the digest must equal the SHA-256 of the returned bytes. No PAT, Docker daemon,
Coolify credential, database access, or application volume is needed. The JSON
result is suitable for a native scheduler; exit 2 means blocked (including API
limits or a registry failure), and exit 0 means no update or clone eligibility,
never deployment. The check does not start containers or pull image layers.
The published manifest digest is not a provenance/signature verdict. Production
promotion still requires isolated restore/migration/rollback, a fresh consistent
backup, resource admission and target-specific deployment authorization. Keep
the checker separate from the production workload; do not attach deploy tokens
or the Docker socket. The checker may be run with a system-level timeout.
