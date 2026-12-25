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

## Separate Coolify native checker

The checker has its own image build workflow, separate from production GBrain.
The hosted runner resolves the official Python 3.12 Alpine base to its digest,
runs the non-root read-only container smoke test with no network, and publishes
only a source-SHA version on the default branch. The Docker Hub base is resolved
at build time; the final image must be deployed by its verified registry digest,
not a mutable tag. Approve base updates separately if a reproducible fixed base
is required. The example Compose file is a standalone service without database
network, volumes, ports, deploy credentials, or a Docker socket. It has a
64 MiB memory limit, 0.10 CPU, 16 PID limit, and no capabilities.

After the package is anonymously readable and the host resource owner approves
a small pull/start, render `runtime/checker-compose.example.yml` with the verified
image digest and create a separate Coolify service. Use a native scheduled task
in container `checker`, e.g. daily at 03:10 in the Coolify scheduler time zone:
`python3 /opt/gbrain-checker/candidate-check.py --health-url https://example.invalid/health`.
Replace the example health endpoint with the operator-configured live endpoint.
Set timeout 60 seconds, and validate task execution output. Exit 2 is deliberately
a blocked candidate, not a reason to restart anything. Preserve the existing
GBrain dry-run task until the independent task is verified. No auto-promotion.
The checker cannot deploy, access DB credentials or invoke GBrain mutations.

## Recovery receipt admission (offline, read-only)

`runtime/recovery-admission.py` checks a local receipt against the exact candidate,
current image digest/version, target ID, backup files, isolated rehearsal and
current resource lease. It hashes `database.dump` and `brain.tar.gz` and refuses
symlinks, mismatches, stale backup, expired lease, non-quiesced backup, mixed lab
and target, or missing migration/HTTP/MCP/rollback/data-invariant results. Receipts
and actual backup artifacts are private and must stay out of this repository.
The receipt schema and synthetic fixture are defined in the tests. A pass means
REVIEW_REQUIRED with deployment_allowed=false, not authority to promote.
Receipt claims are unsigned; only an independently authenticated lab/backup
adapter can attest actual execution and guarantee fencing. The script does not
perform a dump, restore, migration, rollback, or deploy. Do not run it on actual
large backup files without coordinating I/O. Real acceptance must use an admitted
isolated lab with resource lease, quiesce the intended application only, take a
consistent database/home snapshot, verify both hashes and restoreability, run
migration + HTTP/MCP + data invariants, then prove rollback to the exact previous
digest using the same backup and verify data invariants again. Never use a live
production database or provider credentials in rehearsal. Until this is measured
and an authorized actuator exists, native promotion remains disabled.

## Hosted synthetic recovery executor

The PR-only `gbrain-recovery-fixture.yml` workflow uses a fresh GitHub-hosted
Ubuntu runner, resolves the official PostgreSQL 16 Alpine image by digest, and
runs `runtime/recovery-fixture.py` using only synthetic rows and home files.
It creates three uniquely named, labeled PostgreSQL containers on no network,
with no published ports or host mounts. Source data is seeded by the controller
only; no external writer or provider exists. It takes a custom-format pg_dump
and a bounded home archive, checks SHA-256, restores to a separate clone,
applies a synthetic schema migration, injects a transaction failure, restores
into a third fresh container, and compares rows, schema, home bytes and backup
hashes again. It removes only owned fixture containers and anonymous volumes;
cleanup ambiguity blocks the result. All work is local to the hosted runner.

A pass reports SYNTHETIC_LAB_PASS, explicitly not a production recovery receipt.
The runner cannot read a production DB or GBrain home and does not exercise
actual GBrain upstream migrations, HTTP/MCP, or real write fencing. No real
database backup or recovery is proven. The fixture proves the mechanics before
a separately admitted GBrain-specific adapter and isolated lab are available.
Never pass real backup data to this workflow or weaken the upstream risk gate.
Actual GBrain migration rehearsal requires an eligible exact candidate, fenced
consistent snapshots, lab resource lease, isolated network and no provider
credentials, target-specific data checks, actual HTTP/MCP probes and exact
rollback digest, all distinct from any production promotion authorization.

## Actual GBrain current-version baseline restore (hosted synthetic data)

The PR-only baseline workflow builds exact reference version 0.60.865.0 from
its official checksummed release, resolves a pgvector PostgreSQL 16 image by
digest, and uses only fresh synthetic data. It does not run the blocked new
stable candidate. Two distinct internal Docker networks and scoped named pairs
contain only fixtures: no published ports, external mounts, provider keys or
production credentials. The fixture PostgreSQL connection explicitly uses SSL disabled solely on its private internal network (upstream requires TLS by default for non-loopback hosts). Never apply this setting to production. The application uses no embeddings, imports a synthetic
Markdown canary, mints a disposable read-only bearer, tests health, anonymous
MCP denial, authenticated initialize/tools/list/get_page, then stops the fixture
app before the DB dump and home tar. A fresh same-version pair restores the
exact snapshot and must read the same canary through CLI and HTTP/MCP.
Temporary artifacts are hashed, cleanup is scoped to the exact owned labels.
The output is baseline evidence only: candidate_migration_tested=false,
production_backup_tested=false and deployment_allowed=false.
The pinned version and commands are intentionally version-specific. Do not run
on private data or a self-hosted production daemon. Real old-to-new migration
and rollback require a separate eligible upstream candidate and authenticated
lab lease; do not infer permission from baseline or synthetic schema tests.

## Reviewed old-to-new GBrain rehearsal (hosted synthetic only)

`gbrain-candidate-lab.yml` is a manual dispatch on the default branch, on a
fresh GitHub-hosted runner, not a local/self-hosted or production actuator.
Supply an independently reviewed newer stable version, its exact public GHCR
manifest digest, a pinned pgvector image, and **exactly one** baseline source:
the verified reference 0.60.865.0 registry digest, or the SHA-256 of its official
checksummed release archive. In the latter mode the workflow builds the reference
image, checks the reviewed archive hash before building, obtains the immutable
local image ID and uses that ID for both source and rollback. A reference build
is not necessarily byte-identical to an existing production image. Registry
and local image digests are different identities and are reported separately.

The executor re-evaluates official stable notes and verifies the anonymous
registry manifest before Docker acquisition, before candidate creation and
again immediately before migration. A changed version/digest, blocked upstream,
missing reviewed input, image config/identity mismatch, or transport failure
blocks the run. The public note screen alone is not a security review; dispatch
requires the operator's separate upstream compatibility/security review of the
exact candidate. Normal PR packaging validation remains on the previously
accepted baseline rather than executing an unreviewed latest binary.

The synthetic source is seeded and verified using CLI, HTTP and authenticated
MCP, stopped and fenced, then backed up. A fresh internal candidate pair
restores the original dump and home without invoking GBrain CLI before the
explicit `apply-migrations` command. It checks expected version, HTTP, anonymous
MCP denial, authenticated MCP read, and an exact CLI canary hash; the candidate
is fenced prior to rollback. A third pair independent of both old and candidate
databases uses the same original hashed backup and the exact old image ID.
Its CLI/HTTP/MCP result and PostgreSQL schema hash must match the original.
Candidate schema hash is recorded, not required to equal the old schema.
Failure triggers one fresh rollback attempt when the original backup and fence
remain verified; no in-place downgrade, migration retry, or rollback from an
altered backup. A migration failure cannot become a pass merely because rollback
succeeded. Owned cleanup ambiguity blocks the outcome.

This adapter cannot accept an actual production backup, registry credential,
production URL or target. Its fixture tests verify ordering/fail-closed logic,
not proof that an untested upstream command works. Actual old-to-new execution
requires an eligible candidate and manual reviewed dispatch. A production
rollback additionally needs an independently verified retained production image
(by its actual ID/digest), an authenticated infrastructure lease, real quiesced
backup, target invariants and independent promotion review. Never export private
production images/data to the public repository or hosted runner. All outputs
remain synthetic_only=true, production_backup_tested=false and
deployment_allowed=false.
