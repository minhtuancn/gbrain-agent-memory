# Changelog

## 0.2.0-dev (unreleased)
- Establish public project documentation and security boundaries.
- Policy core and lifecycle integration are under development.
- Add an opt-in read-only OAuth PKCE acceptance probe; never reuse agent credentials.
- Add a host-local credential store and explicit read-only OAuth refresh/session utility.
- Add a private manifest resolver and exact per-command Git checkout trust for native recall planning.
- Add revision-aware managed checkpoint planning, semantic deduplication and opt-in injected-client readback verification (fixture-only).
- Add release gates: public-content scan, production dependency audit and reproducible versioned artifacts with SHA256SUMS.
- Add checksum-verified host-local install, atomic version switch, status and rollback (no hooks or global configuration).
- Allow `checkoutParents` in the private mapping so per-agent worktrees resolve without listing each one; exact Git root and origin are still verified.
- Let the acceptance script (`GAM_ACCEPTANCE_CLIENT_ID`) and the read probe and session (`GAM_READ_CLIENT_ID`) use a pre-registered public OAuth client on servers without dynamic client registration.
- Add an opt-in, one-shot live checkpoint acceptance script with a dedicated `read write` OAuth client limited to one test source, and a create-once path for the first managed checkpoint (`put_page` only behind `allowCreate`).
- Let the acceptance script take a short-lived bearer token limited to the test source (`GAM_ACCEPTANCE_TOKEN`) for headless runs; it is read once, removed from the environment and never printed.
- Accept the advisory `[gbrain notice …]` text blocks that GBrain appends after a JSON tool result; any other extra block is still refused. The acceptance script names the local error behind a block.
- Read agent-written managed checkpoints back through GBrain's quoted wrapper: unwrap only the exact live shape for the page's own slug when the checkpoint marker is present, then verify as before; every other quoted page stays `PAGE_QUOTED`.
- Add a live checkpoint client: content-and-revision page reads, `PAGE_MISSING` and `PAGE_QUOTED` guards, and `edit_page` only behind an explicit transport write opt-in.
- Keep `$` replacement patterns literal when computing the expected checkpoint content, so readback of text such as `$$` verifies.
