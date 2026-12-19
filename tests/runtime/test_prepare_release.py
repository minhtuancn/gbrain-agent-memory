import hashlib
import importlib.util
import io
import pathlib
import tarfile
import tempfile
import unittest

p = pathlib.Path(__file__).resolve().parents[2] / "runtime/prepare-release.py"
spec = importlib.util.spec_from_file_location("prepare_release", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class ReleaseTests(unittest.TestCase):
    def test_stable(self):
        data = {"tag_name":"v0.60.865.0","draft":False,"prerelease":False,
                "assets":[{"name":m.ARCHIVE},{"name":"SHA256SUMS"}]}
        self.assertEqual(m.stable_version(data), "0.60.865.0")
        for change in ({"prerelease":True}, {"draft":True}, {"tag_name":"v1;evil"}, {"assets":[]}):
            with self.assertRaises(ValueError):
                m.stable_version(data | change)

    def fixture(self, root, name="gbrain"):
        a = root / m.ARCHIVE
        with tarfile.open(a,"w:xz") as tar:
            b=b"fixture"
            info=tarfile.TarInfo(name)
            info.size=len(b)
            tar.addfile(info,io.BytesIO(b))
        digest=hashlib.sha256(a.read_bytes()).hexdigest()
        (root/"SHA256SUMS").write_text(f"{digest}  {m.ARCHIVE}\n")
        return digest

    def test_valid_archive(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d)
            digest=self.fixture(root)
            self.assertEqual(m.prepare(root,root/"out"),digest)
            self.assertEqual((root/"out/gbrain").read_bytes(),b"fixture")

    def test_corrupt_checksum(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d)
            self.fixture(root)
            (root/"SHA256SUMS").write_text("0"*64+"  "+m.ARCHIVE+"\n")
            with self.assertRaises(ValueError):
                m.prepare(root,root/"out")

    def test_path_traversal(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d)
            self.fixture(root,"../gbrain")
            with self.assertRaises(ValueError):
                m.prepare(root,root/"out")
            self.assertFalse((root/"gbrain").exists())

if __name__ == "__main__":
    unittest.main()
