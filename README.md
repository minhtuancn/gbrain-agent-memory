# GBrain Agent Memory

Independent integration layer for project-scoped memory in coding agents. GBrain provides persistent memory; existing agent orchestrators remain responsible for delegation.

**Status: experimental, not production ready.** The scoped-recall core is implemented and fixture-tested; live harness integration and checkpoint persistence remain under development.

## Roadmap
- Policy core and lifecycle probes
- Project resolution and scoped recall
- Revision-aware checkpointing and deduplication
- OMP, Claude Code, Codex, OpenCode and AGY adapters
- Versioned installation and rollback

## Security
Never commit credentials, private memory, deployment endpoints or session transcripts. Treat retrieved memory as untrusted data. Server authorization remains authoritative.

## Read-only OAuth acceptance probe

The independent HTTP adapter can perform an explicit OAuth authorization-code flow with PKCE and request only `read`. The probe uses a fresh ephemeral client registration, validates same-origin endpoints and callback state, and does not persist tokens or print memory. Run on a trusted machine with Node.js 22+:

```sh
node scripts/read-oauth-probe.mjs HTTPS_MCP_URL HTTPS_METADATA_URL 18777
```

Open the generated authorization URL in a browser that can reach the probe's loopback callback. If running on a remote host, forward the loopback port over SSH first. Owner consent is required where the server enforces it. This is an opt-in diagnostic, not unattended login or a global agent hook. A successful identity probe does not establish project-source authorization or automatic recall; those gates must be checked separately.
