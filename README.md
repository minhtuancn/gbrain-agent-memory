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

## Persistent read-only session (opt-in, Linux)

After testing, use the dedicated session utility from a private, local terminal. Keep the home directory on a trusted host-local filesystem (not a shared/network mount).

```sh
node scripts/read-oauth-session.mjs authorize HTTPS_MCP_URL HTTPS_METADATA_URL 18777
node scripts/read-oauth-session.mjs check HTTPS_MCP_URL HTTPS_METADATA_URL
node scripts/read-oauth-session.mjs refresh HTTPS_MCP_URL HTTPS_METADATA_URL
```

- `authorize` registers a dedicated read-only client and stores credentials only after the live identity grant passes. It refuses to replace an existing credential; `reauthorize` is an explicit owner-initiated replacement.
- `check` refreshes near expiry and verifies the live identity. `refresh` explicitly exercises refresh-token rotation. If no refresh token is issued, persistent authorization fails closed. A rotated token is saved only after live grant verification; an interrupted verification can require reauthorization.
- Credentials are stored under the current user's `~/.gbrain-agent-memory/` (directory 0700, files 0600), isolated by endpoint; file writes are atomic and serialized. They are not encrypted at rest; OS account and disk security are required. No credential or checkpoint content is printed. A crash can leave a lock; inspect the recorded PID and remove only the stale lock after confirming there is no running session for that endpoint.
- This is a CLI acceptance utility, not an installed global hook. Live authorization, refresh and project-source access must be independently verified.

## Native-first integration

Prefer an already authenticated harness-native GBrain connection when available. The portable advisory skill in `skills/gbrain-memory/SKILL.md` describes a safe workflow without copying tokens or assuming uniform tool names. The native recall planner in `core/native-recall-plan.mjs` resolves an exact repository mapping and returns the intended read operations; the harness still must verify its live grant and returned source. The planner does not perform network calls or install hooks. The independent OAuth probe remains a separate opt-in diagnostic.
