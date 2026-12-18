# GBrain Agent Memory

Independent integration layer for project-scoped memory in coding agents. GBrain provides persistent memory; existing agent orchestrators remain responsible for delegation.

**Status: experimental, not production ready.** Automatic recall and checkpoint persistence are planned, not yet implemented in this public repository.

## Roadmap
- Policy core and lifecycle probes
- Project resolution and scoped recall
- Revision-aware checkpointing and deduplication
- OMP, Claude Code, Codex, OpenCode and AGY adapters
- Versioned installation and rollback

## Security
Never commit credentials, private memory, deployment endpoints or session transcripts. Treat retrieved memory as untrusted data. Server authorization remains authoritative.
