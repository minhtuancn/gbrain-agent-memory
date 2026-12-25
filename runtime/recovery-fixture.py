#!/usr/bin/env python3
"""Run a synthetic PostgreSQL recovery rehearsal ONLY on a hosted CI runner.

No GBrain production data, credentials, URLs, manifests, or deployment API.
The JSON result is deliberately not a production recovery receipt.
"""
import hashlib
import io
import json
import os
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid

IMAGE = re.compile(r"(?:docker\.io/)?(?:library/)?postgres@sha256:[0-9a-f]{64}")
LABEL = "gbrain.fixture.run"
HOME_FILES = {"notes.md": b"# Synthetic notes\n", "version.txt": b"fixture-v1\n"}
ROWS = "1|alpha\n2|beta"
SEED = """CREATE TABLE memories(id integer PRIMARY KEY, body text NOT NULL);
INSERT INTO memories VALUES (1,'alpha'),(2,'beta');
CREATE TABLE schema_version(v integer PRIMARY KEY);
INSERT INTO schema_version VALUES (1);"""
MIGRATE = """BEGIN;
ALTER TABLE memories ADD COLUMN revision integer NOT NULL DEFAULT 1;
CREATE INDEX memories_revision_idx ON memories(revision);
UPDATE schema_version SET v=2;
COMMIT;"""
ROWS_SQL = "SELECT id::text || '|' || body FROM memories ORDER BY id;"
VERSION_SQL = "SELECT v FROM schema_version;"
COLUMN_SQL = "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='memories' AND column_name='revision';"


class LabError(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise LabError(reason)


def validate_environment(env, image):
    require(env.get("GITHUB_ACTIONS") == "true"
            and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_EVENT_NAME") == "pull_request"
            and env.get("GITHUB_REPOSITORY") == "minhtuancn/gbrain-agent-memory",
            "HOSTED_PULL_REQUEST_FIXTURE_ONLY")
    require(isinstance(image, str) and bool(IMAGE.fullmatch(image)), "PINNED_POSTGRES_IMAGE_REQUIRED")


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def make_home_archive(path, home):
    require(set(home) == set(HOME_FILES), "HOME_FIXTURE_FILES_INVALID")
    with tarfile.open(path, "w:gz") as archive:
        for name, data in sorted(home.items()):
            require(isinstance(data, bytes) and len(data) <= 65536, "HOME_FIXTURE_BYTES_INVALID")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o600
            archive.addfile(info, io.BytesIO(data))


def read_home_archive(path):
    result = {}
    with tarfile.open(path, "r:gz") as archive:
        for entry in archive:
            require(entry.name in HOME_FILES and entry.name not in result and entry.isfile()
                    and 0 <= entry.size <= 65536, "HOME_ARCHIVE_UNSAFE_ENTRY")
            handle = archive.extractfile(entry)
            require(handle is not None, "HOME_ARCHIVE_READ_FAILED")
            with handle:
                data = handle.read(65537)
            require(len(data) == entry.size, "HOME_ARCHIVE_SIZE_MISMATCH")
            result[entry.name] = data
    require(set(result) == set(HOME_FILES), "HOME_ARCHIVE_INCOMPLETE")
    return result


class DockerLab:
    def __init__(self, image, run_id):
        self.image = image
        self.run_id = run_id
        self.names = []
        # Explicit local socket, never a remote Docker context/host.
        self.prefix = ["docker", "--host", "unix:///var/run/docker.sock"]

    def run(self, *args, data=None, stdout=None, timeout=60, accept_failure=False):
        proc = subprocess.run(self.prefix + list(args), input=data,
                              stdout=stdout if stdout is not None else subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=timeout, check=False)
        if proc.returncode != 0 and not accept_failure:
            # Log only a fixed operation name and numeric result, not arbitrary stderr.
            raise LabError(f"DOCKER_{args[0].upper()}_FAILED_{proc.returncode}")
        return proc

    def start(self, role):
        require(role in ("source", "migrated", "rollback"), "INVALID_FIXTURE_ROLE")
        name = f"gbrain-fixture-{self.run_id}-{role}"
        self.names.append(name)
        self.run("run", "--detach", "--pull", "never", "--name", name,
                 "--label", f"{LABEL}={self.run_id}", "--network", "none",
                 "--memory", "512m", "--cpus", "1", "--pids-limit", "128",
                 "--security-opt", "no-new-privileges",
                 "--env", "POSTGRES_HOST_AUTH_METHOD=trust", self.image)
        for _ in range(30):
            result = self.run("exec", name, "pg_isready", "-U", "postgres",
                              "-d", "postgres", accept_failure=True, timeout=5)
            if result.returncode == 0:
                # Wait for final postgres PID 1, not the temporary init server.
                ready = self.run("exec", name, "sh", "-c", 'test "$(cat /proc/1/comm)" = postgres',
                                 accept_failure=True, timeout=5)
                if ready.returncode == 0:
                    check = self.sql(name, "SELECT 1;", accept_failure=True)
                    if check.returncode == 0:
                        return name
            time.sleep(1)
        raise LabError("FIXTURE_DATABASE_NOT_READY")

    def sql(self, name, statement, accept_failure=False):
        require(name in self.names, "UNOWNED_FIXTURE_CONTAINER")
        return self.run("exec", name, "psql", "-X", "-v", "ON_ERROR_STOP=1",
                        "-A", "-t", "-U", "postgres", "-d", "postgres",
                        "-c", statement, accept_failure=accept_failure)

    def query(self, name, statement):
        return self.sql(name, statement).stdout.decode("utf-8").strip()

    def dump(self, source, path):
        require(source in self.names, "UNOWNED_FIXTURE_CONTAINER")
        with path.open("xb") as out:
            self.run("exec", source, "pg_dump", "-U", "postgres", "-d", "postgres",
                     "-F", "c", "--no-owner", "--no-privileges", stdout=out)
        require(path.stat().st_size > 0, "EMPTY_FIXTURE_DUMP")

    def restore(self, name, path):
        require(name in self.names, "UNOWNED_FIXTURE_CONTAINER")
        # Fixture dumps are small; refuse to load arbitrary large input.
        require(0 < path.stat().st_size <= 8 * 1024 * 1024, "FIXTURE_DUMP_SIZE_INVALID")
        self.run("exec", "-i", name, "pg_restore", "-U", "postgres",
                 "-d", "postgres", "--exit-on-error", "--no-owner",
                 "--no-privileges", data=path.read_bytes())

    def cleanup(self):
        good = True
        for name in reversed(self.names):
            try:
                check = self.run("inspect", "--format",
                                 '{{ index .Config.Labels "gbrain.fixture.run" }}',
                                 name, accept_failure=True, timeout=10)
                if check.returncode != 0:
                    # Cannot prove absence or ownership if inspect failed.
                    good = False
                    continue
                if check.stdout.decode().strip() != self.run_id:
                    good = False
                    continue
                removed = self.run("rm", "-f", "-v", name, accept_failure=True, timeout=30)
                good = good and removed.returncode == 0
            except (OSError, subprocess.SubprocessError, LabError):
                good = False
        return good


def invariants(lab, container, version, migrated):
    require(lab.query(container, ROWS_SQL) == ROWS, "ROW_INVARIANT_FAILED")
    require(lab.query(container, VERSION_SQL) == str(version), "SCHEMA_VERSION_FAILED")
    require(lab.query(container, COLUMN_SQL) == ("1" if migrated else "0"), "COLUMN_INVARIANT_FAILED")


def rehearsal(lab, output):
    dump = output / "database.dump"
    home = output / "brain.tar.gz"
    source = lab.start("source")
    lab.sql(source, SEED)
    invariants(lab, source, 1, False)
    # Only the controller writes this synthetic source: no app, no network, no
    # production connection. This is not proof of a real GBrain write fence.
    lab.dump(source, dump)
    make_home_archive(home, HOME_FILES)
    before = {p.name: sha256(p) for p in (dump, home)}
    invariants(lab, source, 1, False)
    require(read_home_archive(home) == HOME_FILES, "BACKUP_HOME_INVARIANT_FAILED")

    clone = lab.start("migrated")
    lab.restore(clone, dump)
    invariants(lab, clone, 1, False)
    clone_home = read_home_archive(home)
    lab.sql(clone, MIGRATE)
    clone_home["version.txt"] = b"fixture-v2\n"
    invariants(lab, clone, 2, True)
    require(clone_home["notes.md"] == HOME_FILES["notes.md"], "MIGRATION_HOME_INVARIANT_FAILED")

    # Inject a duplicate-key failure in a transaction after the valid migration.
    # Restore into a third independent container rather than undoing live schema.
    failed = lab.sql(clone, "BEGIN; INSERT INTO memories VALUES (1,'duplicate',1); COMMIT;",
                     accept_failure=True)
    require(failed.returncode != 0, "INJECTED_FAILURE_NOT_OBSERVED")
    invariants(lab, clone, 2, True)
    rollback = lab.start("rollback")
    lab.restore(rollback, dump)
    invariants(lab, rollback, 1, False)
    require(read_home_archive(home) == HOME_FILES, "ROLLBACK_HOME_INVARIANT_FAILED")
    invariants(lab, source, 1, False)
    require({p.name: sha256(p) for p in (dump, home)} == before, "BACKUP_MUTATED")
    return {"backup_sha256": before, "source_unchanged": True, "restore": True,
            "migration": True, "injected_failure": True, "rollback": True}


def main():
    image = os.environ.get("FIXTURE_POSTGRES_IMAGE", "")
    try:
        validate_environment(os.environ, image)
    except LabError as exc:
        print(json.dumps({"status": "BLOCKED", "reason": str(exc), "deployment_allowed": False}))
        return 2
    lab = DockerLab(image, uuid.uuid4().hex[:20])
    result = {"status": "BLOCKED", "reason": "REHEARSAL_NOT_COMPLETE"}
    try:
        with tempfile.TemporaryDirectory(prefix="gbrain-fixture-") as tmp:
            evidence = rehearsal(lab, pathlib.Path(tmp))
        result = {"status": "SYNTHETIC_LAB_PASS", "image": image, **evidence}
    except (LabError, OSError, subprocess.SubprocessError, ValueError, tarfile.TarError) as exc:
        result = {"status": "BLOCKED", "reason": str(exc) if isinstance(exc, LabError) else type(exc).__name__}
    finally:
        cleanup = lab.cleanup()
    if not cleanup:
        result = {"status": "BLOCKED", "reason": "FIXTURE_CLEANUP_UNVERIFIED"}
    result.update({"deployment_allowed": False, "gbrain_migration_tested": False,
                   "production_backup_tested": False, "cleanup": cleanup})
    print(json.dumps(result, sort_keys=True))
    return 0 if result["status"] == "SYNTHETIC_LAB_PASS" else 2


if __name__ == "__main__":
    sys.exit(main())
