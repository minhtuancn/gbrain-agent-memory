import datetime as dt
import hashlib
import importlib.util
import pathlib
import tempfile
import unittest

p = pathlib.Path(__file__).resolve().parents[2] / "runtime/recovery-admission.py"
spec = importlib.util.spec_from_file_location("recovery_admission", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = pathlib.Path(self.temp.name)
        self.old = "sha256:" + "a" * 64
        self.new = "sha256:" + "b" * 64
        self.now = dt.datetime(2026, 1, 1, 4, tzinfo=dt.timezone.utc)
        self.candidate = {"status": "ELIGIBLE_FOR_CLONE", "version": "1.3.0", "digest": self.new}
        artifacts = {}
        for name in m.FILES:
            data = ("fixture-" + name).encode()
            (self.directory / name).write_bytes(data)
            artifacts[name] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        self.receipt = {
            "schema": 1, "target": "production-fixture", "lab_target": "lab-fixture",
            "current_version": "1.2.0", "current_digest": self.old,
            "candidate_version": "1.3.0", "candidate_digest": self.new,
            "backup": {"id": "backup-fixture", "quiesced": True, "writes_fenced": True,
                       "database_consistent": True, "started_at": "2026-01-01T01:00:00Z",
                       "completed_at": "2026-01-01T01:10:00Z", "artifacts": artifacts},
            "rehearsal": {
                "backup_id": "backup-fixture", "lab_target": "lab-fixture",
                "candidate_digest": self.new, "rollback_digest": self.old, "rollback_version": "1.2.0",
                "started_at": "2026-01-01T02:00:00Z", "completed_at": "2026-01-01T03:00:00Z",
                **dict.fromkeys(("isolated", "no_production_network", "no_provider_credentials",
                                 "restore_pass", "migration_pass", "http_pass", "mcp_pass",
                                 "data_invariants_pass", "rollback_pass", "rollback_data_invariants_pass"), True),
            },
            "resources": {"lease_id": "lease-fixture", "lab_target": "lab-fixture",
                          "granted_at": "2026-01-01T01:30:00Z", "expires_at": "2026-01-01T05:00:00Z",
                          **dict.fromkeys(("exclusive", "host_io_pass", "guest_io_pass", "disk_pass", "memory_pass"), True)}
        }

    def result(self):
        return m.assess(self.candidate, self.receipt, self.directory, "production-fixture", "1.2.0", self.old, self.now)

    def test_consistent_receipt_never_allows_deploy(self):
        r = self.result()
        self.assertEqual(r["status"], "REVIEW_REQUIRED")
        self.assertIs(r["deployment_allowed"], False)

    def test_upstream_block_overrides_all_evidence(self):
        self.candidate["status"] = "BLOCKED"
        self.assertEqual(self.result()["reason"], "UPSTREAM_OR_REGISTRY_NOT_ADMITTED")

    def test_nonquiesced_backup(self):
        self.receipt["backup"]["quiesced"] = False
        self.assertEqual(self.result()["reason"], "CONSISTENT_BACKUP_NOT_ATTESTED")

    def test_wrong_digest(self):
        self.receipt["candidate_digest"] = self.old
        self.assertEqual(self.result()["reason"], "RECEIPT_TARGET_OR_IMAGE_MISMATCH")

    def test_wrong_rollback(self):
        self.receipt["rehearsal"]["rollback_digest"] = self.new
        self.assertEqual(self.result()["reason"], "REHEARSAL_BINDING_MISMATCH")

    def test_failed_mcp(self):
        self.receipt["rehearsal"]["mcp_pass"] = False
        self.assertEqual(self.result()["reason"], "REHEARSAL_NOT_ATTESTED")

    def test_expired_lease(self):
        self.receipt["resources"]["expires_at"] = "2026-01-01T03:30:00Z"
        self.assertEqual(self.result()["reason"], "RESOURCE_LEASE_EXPIRED_OR_CLOCK_INVALID")

    def test_wrong_lab(self):
        self.receipt["lab_target"] = "production-fixture"
        self.assertEqual(self.result()["reason"], "LAB_NOT_DISTINCT")

    def test_hash_mismatch(self):
        p = self.directory / "database.dump"
        p.write_bytes(b"x" * p.stat().st_size)
        self.assertEqual(self.result()["reason"], "BACKUP_ARTIFACT_HASH_MISMATCH")

    def test_symlink_refused(self):
        p = self.directory / "database.dump"
        p.unlink()
        p.symlink_to(self.directory / "brain.tar.gz")
        self.assertEqual(self.result()["reason"], "BACKUP_ARTIFACT_UNREADABLE")

    def test_stale_backup(self):
        self.receipt["backup"]["started_at"] = "2025-12-31T20:00:00Z"
        self.assertEqual(self.result()["reason"], "BACKUP_STALE_OR_CLOCK_INVALID")

    def test_missing_receipt(self):
        self.receipt = None
        self.assertEqual(self.result()["status"], "BLOCKED")


if __name__ == "__main__":
    unittest.main()
