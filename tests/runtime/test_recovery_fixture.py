import importlib.util
import io
import pathlib
import tarfile
import tempfile
import unittest

p = pathlib.Path(__file__).resolve().parents[2] / "runtime/recovery-fixture.py"
spec = importlib.util.spec_from_file_location("recovery_fixture", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class FixtureTests(unittest.TestCase):
    def setUp(self):
        self.env = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
                    "GITHUB_EVENT_NAME": "pull_request", "GITHUB_REPOSITORY": "minhtuancn/gbrain-agent-memory"}
        self.image = "postgres@sha256:" + "a" * 64
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = pathlib.Path(self.tmp.name) / "brain.tar.gz"

    def test_hosted_only_and_digest(self):
        m.validate_environment(self.env, self.image)
        with self.assertRaisesRegex(m.LabError, "HOSTED_PULL_REQUEST"):
            m.validate_environment({**self.env, "RUNNER_ENVIRONMENT": "self-hosted"}, self.image)
        with self.assertRaisesRegex(m.LabError, "PINNED_POSTGRES"):
            m.validate_environment(self.env, "postgres:latest")

    def test_reject_other_repo_and_event(self):
        for changed in ({"GITHUB_REPOSITORY": "example/other"}, {"GITHUB_EVENT_NAME": "push"}):
            with self.assertRaises(m.LabError):
                m.validate_environment({**self.env, **changed}, self.image)

    def test_home_roundtrip(self):
        m.make_home_archive(self.path, m.HOME_FILES)
        self.assertEqual(m.read_home_archive(self.path), m.HOME_FILES)
        self.assertEqual(len(m.sha256(self.path)), 64)

    def test_home_archive_rejects_traversal(self):
        with tarfile.open(self.path, "w:gz") as t:
            info = tarfile.TarInfo("../outside")
            info.size = 1
            t.addfile(info, io.BytesIO(b"x"))
        with self.assertRaisesRegex(m.LabError, "UNSAFE_ENTRY"):
            m.read_home_archive(self.path)

    def test_home_archive_rejects_symlink(self):
        with tarfile.open(self.path, "w:gz") as t:
            info = tarfile.TarInfo("notes.md")
            info.type = tarfile.SYMTYPE
            info.linkname = "../outside"
            t.addfile(info)
        with self.assertRaisesRegex(m.LabError, "UNSAFE_ENTRY"):
            m.read_home_archive(self.path)

    def test_home_archive_rejects_duplicates(self):
        with tarfile.open(self.path, "w:gz") as t:
            for _ in range(2):
                info = tarfile.TarInfo("notes.md")
                info.size = 1
                t.addfile(info, io.BytesIO(b"x"))
        with self.assertRaisesRegex(m.LabError, "UNSAFE_ENTRY"):
            m.read_home_archive(self.path)

    def test_backup_home_missing_file(self):
        with self.assertRaises(m.LabError):
            m.make_home_archive(self.path, {"notes.md": b"fixture"})

    def test_docker_target_fixed_and_unowned_rejected(self):
        lab = m.DockerLab(self.image, "synthetic")
        self.assertEqual(lab.prefix[1:], ["--host", "unix:///var/run/docker.sock"])
        with self.assertRaisesRegex(m.LabError, "UNOWNED"):
            lab.sql("another-container", "SELECT 1;")


if __name__ == "__main__":
    unittest.main()
