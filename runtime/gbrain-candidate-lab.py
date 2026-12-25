#!/usr/bin/env python3
"""Exact-image synthetic migration/rollback, exclusively on a dispatched hosted runner."""
import hashlib
import http.client
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile

def load(name):
    spec = importlib.util.spec_from_file_location(name, pathlib.Path(__file__).with_name(name+".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

base = load("gbrain-baseline-lab")
checker = load("candidate-check")
DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
REPO = "ghcr.io/" + checker.REPOSITORY
ERRORS = (base.Blocked, OSError, ValueError, TypeError, subprocess.SubprocessError, tarfile.TarError, checker.CheckError, http.client.HTTPException)

def require(ok, reason):
    base.require(ok, reason)

def valid_digest(value):
    return isinstance(value, str) and bool(DIGEST.fullmatch(value))

def inputs(env):
    require(env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get("GITHUB_REPOSITORY") == "minhtuancn/gbrain-agent-memory"
            and env.get("GITHUB_REF") == "refs/heads/main", "DISPATCHED_HOSTED_MAIN_ONLY")
    pg = env.get("LAB_PGVECTOR_IMAGE", "")
    require(bool(base.PG_IMAGE.fullmatch(pg)), "PINNED_PGVECTOR_IMAGE_REQUIRED")
    version = env.get("LAB_CANDIDATE_VERSION", "")
    candidate = env.get("LAB_CANDIDATE_DIGEST", "")
    baseline = env.get("LAB_BASELINE_DIGEST", "")
    archive = env.get("LAB_BASELINE_ARCHIVE_SHA256", "")
    require(valid_digest(candidate), "REVIEWED_CANDIDATE_DIGEST_REQUIRED")
    require((valid_digest(baseline) and not archive and candidate != baseline)
            or (not baseline and bool(re.fullmatch(r"[a-f0-9]{64}", archive))),
            "ONE_EXACT_BASELINE_SOURCE_REQUIRED")
    require(checker.admission.version(version) > checker.admission.version(base.VERSION), "CANDIDATE_NOT_NEWER")
    return version, candidate, baseline, pg

def live_review(version, candidate, baseline, check=checker.check, resolve=checker.resolve_registry):
    # No operator-provided gate JSON. Re-read the upstream note and registry.
    latest = check(current=base.VERSION)
    require(latest.get("status") == "ELIGIBLE_FOR_CLONE", "LIVE_UPSTREAM_NOT_ELIGIBLE")
    require(latest.get("version") == version and latest.get("digest") == candidate,
            "LIVE_CANDIDATE_BINDING_CHANGED")
    if baseline:
        actual = resolve(base.VERSION)
        require(actual.get("name") == baseline, "LIVE_BASELINE_BINDING_CHANGED")

def inspect_image(meta, ref, version, *, archive=None, image_id=None):
    require(isinstance(meta, dict), "IMAGE_INSPECT_INVALID")
    if ref is not None:
        require(ref in (meta.get("RepoDigests") or []), "PULLED_MANIFEST_NOT_BOUND")
    else:
        require(valid_digest(image_id) and meta.get("Id") == image_id and
                isinstance(archive,str) and bool(re.fullmatch(r"[a-f0-9]{64}", archive)),
                "REFERENCE_IMAGE_NOT_BOUND")
    require(valid_digest(meta.get("Id")), "PULLED_IMAGE_ID_INVALID")
    config = meta.get("Config") or {}
    labels = config.get("Labels") or {}
    require(meta.get("Os") == "linux" and meta.get("Architecture") == "amd64"
            and config.get("User") == "10001:10001" and not config.get("Volumes")
            and config.get("Entrypoint") == ["/usr/bin/tini","--"]
            and config.get("WorkingDir") == "/brain",
            "UNEXPECTED_RUNTIME_IMAGE_CONFIG")
    require(labels.get("org.opencontainers.image.version") == version
            and isinstance(labels.get("io.gbrain.archive.sha256"), str)
            and re.fullmatch(r"[a-f0-9]{64}", labels["io.gbrain.archive.sha256"]),
            "IMAGE_VERSION_OR_ARCHIVE_LABEL_MISMATCH")
    if archive is not None:
        require(labels.get("io.gbrain.archive.sha256") == archive, "REFERENCE_ARCHIVE_HASH_MISMATCH")
    env = config.get("Env") or []
    require(isinstance(env, list) and all(isinstance(v, str) and
            (v.startswith("PATH=") or v in ("HOME=/brain","GBRAIN_HOME=/brain")) for v in env)
            and "HOME=/brain" in env and "GBRAIN_HOME=/brain" in env,
            "UNEXPECTED_RUNTIME_IMAGE_ENV")
    return meta["Id"]

def pull_runtime(lab, digest, version):
    require(valid_digest(digest), "IMAGE_DIGEST_REQUIRED")
    ref = REPO+"@"+digest
    lab.run("pull", "--platform", "linux/amd64", ref, timeout=180)
    metadata = json.loads(lab.run("image", "inspect", ref).stdout)
    require(isinstance(metadata, list) and len(metadata) == 1, "IMAGE_INSPECT_AMBIGUOUS")
    return inspect_image(metadata[0], ref, version)

def local_reference(lab, image_id, archive):
    require(valid_digest(image_id), "REFERENCE_IMAGE_ID_REQUIRED")
    metadata = json.loads(lab.run("image", "inspect", image_id).stdout)
    require(isinstance(metadata, list) and len(metadata) == 1, "IMAGE_INSPECT_AMBIGUOUS")
    return inspect_image(metadata[0], None, base.VERSION, archive=archive, image_id=image_id)

def hashes(dump, home):
    return {p.name:base.file_hash(p) for p in (dump,home)}

def snapshot(lab, app):
    raw = lab.g(app, "get", base.SLUG)
    require(base.MARKER.encode() in raw, "FIXTURE_CANARY_MISSING")
    return hashlib.sha256(raw).hexdigest()

def schema_hash(lab, db):
    # pg_dump 16 emits random restrict/unrestrict keys; normalize those lines only.
    raw = lab.run("exec", db, "pg_dump", "-U", "postgres", "-d", base.LAB_DB,
                  "--schema-only", "--no-owner", "--no-privileges").stdout
    require(0 < len(raw) <= base.LIMIT, "SCHEMA_DUMP_LIMIT")
    lines = [line for line in raw.splitlines(keepends=True)
             if not re.fullmatch(rb"\\(?:un)?restrict [A-Za-z0-9]+\r?\n?", line)]
    require(any(line.startswith(b"CREATE TABLE ") for line in lines), "SCHEMA_TABLES_MISSING")
    return hashlib.sha256(b"".join(lines)).hexdigest()

def stage_failure(exc):
    # Only allow fixed exception categories (no raw command output or credentials).
    return str(exc) if isinstance(exc, base.Blocked) else type(exc).__name__

def rehearse(lab, version, old_id, new_id, directory, recheck):
    require(valid_digest(old_id) and valid_digest(new_id) and old_id != new_id,
            "DISTINCT_RUNTIME_IMAGE_IDS_REQUIRED")
    lab.stage = "source"
    src_db, src_app = lab.pair("source", image_id=old_id, version=base.VERSION)
    token = lab.seed(src_app)
    lab.probe(src_app, token, version=base.VERSION)
    original_data = snapshot(lab, src_app)
    dump, home = lab.backup(src_db, src_app, directory)
    original = hashes(dump, home)
    original_schema = schema_hash(lab, src_db)
    candidate_schema = None
    rollback_schema = None
    def intact():
        require(hashes(dump,home) == original, "ORIGINAL_BACKUP_CHANGED")
    candidate_ok = False
    rollback_ok = False
    candidate_error = None
    candidate_app = None
    cand_db = None
    # A rollback uses the immutable baseline image and original backup only.
    # If the candidate fails, never retry its migration or reuse its database.
    try:
        lab.stage = "candidate_admission"
        recheck()
        intact()
        lab.stage = "candidate_pair"
        cand_db, candidate_app = lab.pair("candidate", image_id=new_id, version=version)
        lab.restore(cand_db, candidate_app, dump, home, verify_cli=False)
        lab.stage = "candidate_migration_admission"
        recheck()
        intact()
        lab.stage = "candidate_apply_migrations"
        lab.g(candidate_app, "apply-migrations")
        lab.stage = "candidate_probe"
        lab.probe(candidate_app, token, version=version)
        require(snapshot(lab,candidate_app) == original_data, "CANDIDATE_CANARY_CHANGED")
        intact()
        candidate_ok = True
    except ERRORS as exc:
        candidate_error = stage_failure(exc)
    # On a partial pair failure, an owned-app fence must still be proved.
    partial_app = f"gbrain-baseline-{lab.run_id}-candidate-app"
    if candidate_app is None and partial_app in lab.containers:
        candidate_app = partial_app
    try:
        lab.stage = "candidate_fence"
        if candidate_app is not None:
            lab.fence(candidate_app)
        intact()
        if candidate_ok:
            try:
                candidate_schema = schema_hash(lab, cand_db)
            except ERRORS as exc:
                candidate_ok = False
                candidate_error = stage_failure(exc)
        lab.stage = "rollback_pair"
        rb_db, rb_app = lab.pair("rollback", image_id=old_id, version=base.VERSION)
        require(rb_db != src_db and rb_app != src_app and rb_app != candidate_app, "ROLLBACK_NOT_FRESH")
        lab.restore(rb_db, rb_app, dump, home)
        lab.probe(rb_app, token, version=base.VERSION)
        require(snapshot(lab,rb_app) == original_data, "ROLLBACK_CANARY_CHANGED")
        lab.fence(rb_app)
        rollback_schema = schema_hash(lab, rb_db)
        require(rollback_schema == original_schema, "ROLLBACK_SCHEMA_CHANGED")
        intact()
        rollback_ok = True
        rollback_error = None
    except ERRORS as exc:
        rollback_error = stage_failure(exc)
    return {"status":"SYNTHETIC_GBRAIN_MIGRATION_ROLLBACK_PASS" if candidate_ok and rollback_ok else "BLOCKED",
            "candidate_migration_tested":candidate_ok, "rollback_tested":rollback_ok,
            "candidate_error":candidate_error, "rollback_error":rollback_error,
            "backup_hashes":original,"baseline_image_id":old_id,"candidate_image_id":new_id,
            "baseline_schema_sha256":original_schema,"candidate_schema_sha256":candidate_schema,
            "rollback_schema_sha256":rollback_schema}

def execute(env, lab_factory=base.Lab, review=live_review):
    lab = None
    result = {"status":"BLOCKED","candidate_migration_tested":False,"rollback_tested":False}
    try:
        version, candidate, baseline, pg = inputs(env)
        def recheck():
            review(version,candidate,baseline)
        recheck()  # Before even constructing the Docker adapter.
        reference_id = env.get("LAB_BASELINE_IMAGE_ID", "")
        archive = env.get("LAB_BASELINE_ARCHIVE_SHA256", "")
        require(bool(baseline) or valid_digest(reference_id), "REFERENCE_IMAGE_ID_REQUIRED")
        lab = lab_factory(pg)
        lab.stage = "pull_reviewed_images"
        old_id = (pull_runtime(lab, baseline, base.VERSION) if baseline
                  else local_reference(lab, reference_id, archive))
        new_id = pull_runtime(lab, candidate, version)
        require(old_id != new_id, "DISTINCT_RUNTIME_IMAGE_IDS_REQUIRED")
        lab.run("pull", "--platform", "linux/amd64", pg, timeout=180)
        recheck()
        with tempfile.TemporaryDirectory(prefix="gbrain-candidate-") as tmp:
            result = rehearse(lab,version,old_id,new_id,pathlib.Path(tmp),recheck)
        result.update({"baseline_version":base.VERSION,"candidate_version":version,
                       "baseline_registry_digest":baseline or None,"baseline_archive_sha256":archive or None,
                       "baseline_source":"registry" if baseline else "checksummed_reference_build",
                       "candidate_registry_digest":candidate,
                       "postgres_image":pg})
    except ERRORS as exc:
        result.update({"status":"BLOCKED","reason":stage_failure(exc),
                       "stage":lab.stage if lab is not None else "admission"})
    finally:
        cleanup = lab.cleanup() if lab is not None else True
    if not cleanup:
        result.update({"status":"BLOCKED","cleanup_reason":"OWNED_CLEANUP_UNVERIFIED"})
    result.update({"cleanup":cleanup,"production_backup_tested":False,"deployment_allowed":False,
                   "synthetic_only":True})
    return result

def main():
    if sys.argv[1:] == ["--preflight"]:
        try:
            version,candidate,baseline,_ = inputs(os.environ)
            live_review(version,candidate,baseline)
            result = {"status":"SYNTHETIC_LAB_PREFLIGHT_PASS","deployment_allowed":False}
        except ERRORS as exc:
            result = {"status":"BLOCKED","reason":stage_failure(exc),"deployment_allowed":False}
        print(json.dumps(result,sort_keys=True))
        return 0 if result["status"] == "SYNTHETIC_LAB_PREFLIGHT_PASS" else 2
    if len(sys.argv) != 1:
        return 2
    result = execute(os.environ)
    print(json.dumps(result,sort_keys=True))
    return 0 if result["status"] == "SYNTHETIC_GBRAIN_MIGRATION_ROLLBACK_PASS" else 2

if __name__ == "__main__":
    sys.exit(main())
