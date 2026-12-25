# GBrain runtime image
The workflow checks the official upstream stable release, verifies its checksummed binary archive, and builds a Linux amd64 runtime. Only the default branch may publish a versioned GHCR image. No mutable latest tag or automatic production deployment.

The image runs as UID 10001 with the /brain volume contract. It contains no configuration, secrets, or memory data. Before deployment, verify the image digest, restore database and home snapshots on an isolated network, check migrations and MCP health, obtain a consistent backup, and update only the target service through the deployment platform. Retain the previous image and recovery artifacts. Never mount a Docker socket into the GBrain application or upgrade its binary in place.

## Read-only release admission

Run `python3 runtime/release-admission.py CURRENT RELEASE_JSON REGISTRY_VERSIONS_JSON` using the official upstream latest-release JSON and the GHCR package versions response. The gate rejects prereleases, non-newer versions, missing or ambiguous digests, missing notes and conservative warning signals in release notes. `ELIGIBLE_FOR_CLONE` permits an isolated restore/migration test only; it is not permission to deploy. `BLOCKED` has exit code 2 and requires review. `NO_UPDATE` exits 0 and must not deploy. This heuristic is a fail-closed first screen, not a proof of security; verify the registry manifest by digest, compatibility and upstream advisories separately. Never promote a candidate solely because this script exits 0.
