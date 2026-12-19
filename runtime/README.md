# GBrain runtime image
The workflow checks the official upstream stable release, verifies its checksummed binary archive, and builds a Linux amd64 runtime. Only the default branch may publish a versioned GHCR image. No mutable latest tag or automatic production deployment.

The image runs as UID 10001 with the /brain volume contract. It contains no configuration, secrets, or memory data. Before deployment, verify the image digest, restore database and home snapshots on an isolated network, check migrations and MCP health, obtain a consistent backup, and update only the target service through the deployment platform. Retain the previous image and recovery artifacts. Never mount a Docker socket into the GBrain application or upgrade its binary in place.
