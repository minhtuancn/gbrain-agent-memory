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

On a server without dynamic client registration, register a public read-only client for the loopback redirect URI and set `GAM_READ_CLIENT_ID` to its ID before running the probe or the session commands.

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

### Trusted local checkout mapping

Create an operator-owned, private manifest (0600) outside the repository, e.g. `~/.gbrain-agent-memory/project-map.json`. The following values are synthetic examples only:

```json
{"version":1,"mappings":[{"repository":"example.org/team/project","project":"project-a","source":"project-a","checkoutRoots":["/home/operator/projects/project-a"]}]}
```

For per-agent worktrees that come and go, a mapping may instead (or also) declare `checkoutParents` (up to 10 absolute directories): only a direct child directory of a declared parent is considered, and it must itself be the Git root; its exact origin selects exactly one mapping, so one parent can hold worktrees of several mapped repositories. The parent itself, loose folders, nested repositories, symlinked parents, two candidate roots and an origin matched by two entries are rejected.

Run `node scripts/native-recall-plan.mjs /path/to/checkout /path/to/private-map.json`. It validates the actual Git root and exact configured origin against the explicitly declared checkout, fails closed on overlaps, nested repositories, ambiguous remotes and unsafe file permissions, and sets an exact per-command Git trust exception only. It makes no global Git configuration changes and returns a plan rather than executing MCP requests. A mapping is not a grant: before any recall, the native harness must check the current identity and exact source permission. Never map an unrelated repository to a conveniently readable source.

## Revision-aware checkpoint planning (experimental)

`core/checkpoint-plan.mjs` validates an exact project grant, an existing managed block in `current-checkpoint`, and a caller-supplied previously observed revision. It normalizes structured evidence, compares semantic hashes (excluding the observation date), and returns `UNCHANGED`, `BLOCKED`, or a narrowly scoped proposed `edit_page` operation with deterministic request ID and expected revision. Unmanaged pages, foreign repositories, malformed blocks or conflicting evidence are not modified. Existing surrounding notes are preserved.

`core/checkpoint-session.mjs` provides an injected-client, **plan-only by default** orchestration contract. An explicit execution opt-in checks the grant before reading, submits at most one edit, refuses stale revisions and pending requests, and verifies the exact resulting page and changed revision before reporting PASS. Network/ambiguous outcomes are not retried automatically. The caller is responsible for bounded native tool requests and verifying the operator's authorization. The current public implementation is fixture-tested only; no production writer or global hook is installed. Existing pages require explicit managed-block initialization; never replace an entire checkpoint automatically. Structured fields are restricted and screened heuristically, not a guarantee that all secret forms are recognized; review content before use.

### Live GBrain checkpoint adapter

`createCheckpointClient(transport)` in `core/gbrain-client.mjs` connects `checkpointSession` to a native MCP transport. It always reads with `include_content:true` and keeps only `source_id`, `slug`, `revision`, `content` and `deleted_at`; grant metadata other than scopes, read sources, write source and operations is dropped. `edit_page` is forwarded only with an expected revision and 1 to 50 literal edits, never with `force`, and the transport rejects it unless created with `allowWrite: true`. A `page_not_found` reply becomes `PAGE_MISSING`; other tool errors expose only their short code.

A read-only check against a live GBrain (2026-12-18) showed that agent-written pages are returned wrapped as quoted source material (`quoted: "transcript"`), so their returned text is not the stored markdown. A live write on 2026-12-19 confirmed that every page written through `put_page` is stored as `agent_written` and returned in that wrapper: one header line naming the page, then one fenced `text` block, longer than any backtick run inside, around the stored markdown. A quoted page is used only when it is `agent_written`, unwraps to exactly that shape for its own slug, and holds this project's managed checkpoint marker; the unwrapped text is still treated as data and must pass the managed-block parser and its semantic hash. Any other quoted page is reported as `PAGE_QUOTED` and is never edited. Operator-curated pages, such as the existing infrastructure checkpoint, come back unwrapped but have no managed block yet, so they report `MANAGED_BLOCK_MISSING`. Creating or initializing a managed checkpoint, and an end-to-end write, still need a dedicated test source and grant.

### Live checkpoint acceptance (opt-in, one shot)

`node scripts/checkpoint-acceptance.mjs HTTPS_MCP_URL HTTPS_METADATA_URL TEST_SOURCE [PORT]` runs the end-to-end check for issue #2 from a private terminal. It registers a dedicated OAuth client with scope `read write`, prints that client's public ID, and waits while the owner grants it the test source only (for example with `gbrain auth rescope --client ID --sources TEST_SOURCE --operations whoami,get_page,edit_page,put_page`, previewed with `--dry-run`). It then refuses to continue unless the live grant reads and writes exactly that one source.

A server without dynamic client registration (`registration_endpoint` absent from its OAuth metadata, as observed on 2026-12-19) cannot issue that client. The owner then registers a public client (`token_endpoint_auth_method: none`) for the redirect URI `http://127.0.0.1:PORT/callback`, grants it the test source as above, and runs the script with `GAM_ACCEPTANCE_CLIENT_ID` set to that client's ID; the grant pause is skipped and the isolation check still applies.

For a headless run, the owner can instead set `GAM_ACCEPTANCE_TOKEN` to a short-lived bearer token limited to the test source (for example `gbrain auth create NAME --scopes read,write --sources TEST_SOURCE`). The script reads it once, removes it from its environment, never prints it, and skips the OAuth flow; the isolation check still applies. Revoke the token right after the run.

The run creates the first managed `current-checkpoint` if the page is missing (`put_page` with no expected revision, never `force`), applies one revision-guarded update, checks that repeating it is `UNCHANGED`, and checks that a stale revision is refused with `REVISION_CONFLICT`. Each step prints only its status. It uses a synthetic repository identity, so it can never match a real checkout mapping, and it refuses `default`, `conversations` and `infrastructure` as the test source. Nothing is persisted; the token lives only for the run. From a Git checkout the recorded commit is `HEAD`; an installed release has no `.git`, so set `GAM_ACCEPTANCE_COMMIT` to the release's commit. If the server returns the new page as quoted source material in any shape other than the one above, the run stops with `READBACK_QUOTED`.

## Release gates, versioned install and rollback

CI runs the unit suites, a heuristic public-content scan of Git-tracked files (`node scripts/public-scan.mjs`), a production dependency audit (lockfile-pinned, `npm ci --ignore-scripts`), and builds a reproducible versioned artifact that is installed and smoke-tested in an isolated home (rollback is covered by the release unit suite). Tag builds (`vX.Y.Z`, matching `VERSION`) produce the same artifact with `SHA256SUMS`. The scanner prints only file, line and rule; operators can add private patterns from a local file via `GAM_SCAN_PATTERNS=/path/to/patterns` without committing them. It is not a complete secret detector, so content review remains required. GitHub dependency review needs the repository Dependency graph setting; it is not enabled yet, so it is not part of the gate.

Host-local install (no hooks, no global configuration, no network calls by the installer):

```sh
node scripts/release.mjs build dist
node scripts/release.mjs install dist/gbrain-agent-memory-VERSION.tgz EXPECTED_SHA256
(cd ~/.gbrain-agent-memory/releases/current && npm ci --ignore-scripts --omit=dev)
node scripts/release.mjs status
node scripts/release.mjs rollback
```

`install` requires the expected SHA-256, accepts only regular files and directories under one versioned top-level folder, refuses an already installed version, and switches `current` atomically. Releases live under `~/.gbrain-agent-memory/releases/` (0700, state file 0600); the previous ten versions are kept for `rollback`. Installing a release does not activate recall or checkpoint writes in any harness.
