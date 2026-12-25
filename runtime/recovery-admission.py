#!/usr/bin/env python3
"""Verify a local recovery receipt and backup bytes; never executes or promotes."""
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import stat
import sys

_spec = importlib.util.spec_from_file_location("release_admission", pathlib.Path(__file__).with_name("release-admission.py"))
_gate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_gate)

DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
HASH = re.compile(r"[a-f0-9]{64}")
IDENTITY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}")
FILES = ("database.dump", "brain.tar.gz")
MAX_BACKUP_AGE = dt.timedelta(hours=6)


class Rejected(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Rejected(reason)


def identity(value):
    return isinstance(value, str) and bool(IDENTITY.fullmatch(value))


def digest(value):
    return isinstance(value, str) and bool(DIGEST.fullmatch(value))


def clock(value):
    require(isinstance(value, str), "INVALID_TIMESTAMP")
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise Rejected("INVALID_TIMESTAMP") from None
    require(parsed.tzinfo is not None, "INVALID_TIMESTAMP")
    return parsed.astimezone(dt.timezone.utc)


def all_true(section, keys, reason):
    require(isinstance(section, dict) and all(section.get(k) is True for k in keys), reason)


def artifact_hash(directory, name, spec):
    require(isinstance(spec, dict), "BACKUP_ARTIFACT_METADATA_INVALID")
    require(type(spec.get("bytes")) is int and spec["bytes"] > 0
            and isinstance(spec.get("sha256"), str) and HASH.fullmatch(spec["sha256"]),
            "BACKUP_ARTIFACT_METADATA_INVALID")
    # Never follow a final-component symlink or read a non-regular file.
    try:
        fd = os.open(directory / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as handle:
            before = os.fstat(handle.fileno())
            require(stat.S_ISREG(before.st_mode) and before.st_size == spec["bytes"],
                    "BACKUP_ARTIFACT_SIZE_OR_TYPE_MISMATCH")
            hasher = hashlib.sha256()
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                hasher.update(chunk)
            after = os.fstat(handle.fileno())
            require((before.st_size, before.st_mtime_ns, before.st_ctime_ns)
                    == (after.st_size, after.st_mtime_ns, after.st_ctime_ns),
                    "BACKUP_ARTIFACT_CHANGED")
            require(hasher.hexdigest() == spec["sha256"], "BACKUP_ARTIFACT_HASH_MISMATCH")
    except OSError:
        raise Rejected("BACKUP_ARTIFACT_UNREADABLE") from None


def assess(candidate, receipt, backup_dir, target, current_version, current_digest, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    try:
        require(isinstance(candidate, dict) and candidate.get("status") == "ELIGIBLE_FOR_CLONE",
                "UPSTREAM_OR_REGISTRY_NOT_ADMITTED")
        require(digest(candidate.get("digest")) and digest(current_digest)
                and candidate["digest"] != current_digest, "INVALID_IMAGE_DIGEST")
        require(_gate.version(candidate.get("version")) > _gate.version(current_version),
                "CANDIDATE_NOT_NEWER")
        require(identity(target) and isinstance(receipt, dict) and type(receipt.get("schema")) is int
                and receipt["schema"] == 1, "INVALID_RECEIPT")
        expected = {"target": target, "current_version": current_version, "current_digest": current_digest,
                    "candidate_version": candidate["version"], "candidate_digest": candidate["digest"]}
        require(all(receipt.get(k) == v for k, v in expected.items()), "RECEIPT_TARGET_OR_IMAGE_MISMATCH")
        lab = receipt.get("lab_target")
        require(identity(lab) and lab != target, "LAB_NOT_DISTINCT")
        backup = receipt.get("backup")
        all_true(backup, ("quiesced", "writes_fenced", "database_consistent"), "CONSISTENT_BACKUP_NOT_ATTESTED")
        require(identity(backup.get("id")), "INVALID_BACKUP_ID")
        b0, b1 = clock(backup.get("started_at")), clock(backup.get("completed_at"))
        require(now - MAX_BACKUP_AGE <= b0 <= b1 <= now, "BACKUP_STALE_OR_CLOCK_INVALID")
        artifacts = backup.get("artifacts")
        require(isinstance(artifacts, dict) and set(artifacts) == set(FILES), "BACKUP_ARTIFACTS_MISSING")
        lab_result = receipt.get("rehearsal")
        all_true(lab_result, ("isolated", "no_production_network", "no_provider_credentials",
                             "restore_pass", "migration_pass", "http_pass", "mcp_pass",
                             "data_invariants_pass", "rollback_pass", "rollback_data_invariants_pass"),
                 "REHEARSAL_NOT_ATTESTED")
        require(lab_result.get("backup_id") == backup["id"] and lab_result.get("lab_target") == lab
                and lab_result.get("candidate_digest") == candidate["digest"]
                and lab_result.get("rollback_digest") == current_digest
                and lab_result.get("rollback_version") == current_version, "REHEARSAL_BINDING_MISMATCH")
        r0, r1 = clock(lab_result.get("started_at")), clock(lab_result.get("completed_at"))
        require(b1 <= r0 <= r1 <= now, "REHEARSAL_CLOCK_INVALID")
        resources = receipt.get("resources")
        all_true(resources, ("exclusive", "host_io_pass", "guest_io_pass", "disk_pass", "memory_pass"),
                 "RESOURCE_LEASE_NOT_ATTESTED")
        require(identity(resources.get("lease_id")) and resources.get("lab_target") == lab,
                "RESOURCE_LEASE_BINDING_MISMATCH")
        g0, g1 = clock(resources.get("granted_at")), clock(resources.get("expires_at"))
        require(g0 <= r0 <= r1 <= now < g1, "RESOURCE_LEASE_EXPIRED_OR_CLOCK_INVALID")
        for name in FILES:
            artifact_hash(pathlib.Path(backup_dir), name, artifacts[name])
    except Rejected as exc:
        return {"status": "BLOCKED", "reason": str(exc)}
    except (ValueError, TypeError, OSError):
        return {"status": "BLOCKED", "reason": "INVALID_INPUT"}
    # These are unsigned local claims, not independently verified execution evidence.
    return {"status": "REVIEW_REQUIRED", "reason": "RECEIPT_AND_BACKUP_BYTES_CONSISTENT",
            "candidate_version": candidate["version"], "candidate_digest": candidate["digest"],
            "deployment_allowed": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate-json", required=True)
    parser.add_argument("--receipt-json", required=True)
    parser.add_argument("--backup-dir", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--current-version", required=True)
    parser.add_argument("--current-digest", required=True)
    a = parser.parse_args()
    try:
        candidate = json.loads(pathlib.Path(a.candidate_json).read_text())
        receipt = json.loads(pathlib.Path(a.receipt_json).read_text())
        res = assess(candidate, receipt, a.backup_dir, a.target, a.current_version, a.current_digest)
    except (OSError, ValueError):
        res = {"status": "BLOCKED", "reason": "INVALID_INPUT"}
    print(json.dumps(res, sort_keys=True))
    return 2 if res["status"] == "BLOCKED" else 0


if __name__ == "__main__":
    sys.exit(main())
