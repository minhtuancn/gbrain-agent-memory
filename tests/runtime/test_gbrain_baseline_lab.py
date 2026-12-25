import importlib.util
import io
import pathlib
import tarfile
import tempfile
import unittest

p=pathlib.Path(__file__).resolve().parents[2]/"runtime/gbrain-baseline-lab.py"
spec=importlib.util.spec_from_file_location("baseline_lab",p)
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class BaselineTests(unittest.TestCase):
    def setUp(self):
        self.env={"GITHUB_ACTIONS":"true","RUNNER_ENVIRONMENT":"github-hosted","GITHUB_EVENT_NAME":"pull_request",
                  "GITHUB_REPOSITORY":"minhtuancn/gbrain-agent-memory"}
        self.pg="pgvector/pgvector@sha256:"+"b"*64

    def test_scope(self):
        m.guard(self.env,self.pg)
        with self.assertRaises(m.Blocked):
            m.guard({**self.env,"RUNNER_ENVIRONMENT":"self-hosted"},self.pg)
        with self.assertRaises(m.Blocked):
            m.guard(self.env,"pgvector/pgvector:pg16")

    def test_token_parse_and_ambiguity(self):
        fixture="z"*48
        self.assertEqual(m.parse_token("Token created\n  "+fixture+"\nSave this"),fixture)
        with self.assertRaises(m.Blocked):
            m.parse_token("  "+fixture+"\n  "+"q"*48)

    def test_http_headers(self):
        status,h,b=m.http_response(b"HTTP/1.1 200 OK\r\nMcp-Session-Id: fixture\r\n\r\n{}")
        self.assertEqual((status,h["mcp-session-id"],b),(200,"fixture",b"{}"))

    def test_rpc_json_and_sse(self):
        raw=b'{"jsonrpc":"2.0","id":1,"result":{"ok":true}}'
        self.assertEqual(m.rpc_result(raw,1),{"ok":True})
        self.assertEqual(m.rpc_result(b"event: message\ndata: "+raw+b"\n\n",1),{"ok":True})
        with self.assertRaises(m.Blocked):
            m.rpc_result(b'{"id":1,"error":{"code":-1}}',1)

    def test_home_tar_traversal_and_link(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/"home.tar"
            for name,kind in (("../escape",tarfile.REGTYPE),("link",tarfile.SYMTYPE)):
                with tarfile.open(p,"w") as a:
                    t=tarfile.TarInfo(name);t.type=kind
                    if kind==tarfile.SYMTYPE:t.linkname="outside"
                    a.addfile(t)
                with self.assertRaises(m.Blocked):
                    m.validate_home_tar(p)

    def test_fixture_db_and_redacted_diagnostics(self):
        self.assertEqual(m.LAB_DB_URL, "postgresql://postgres@db:5432/gbrain_fixture?sslmode=disable")
        self.assertEqual(m.classify_failure(b"SSL required"), "TLS")
        self.assertEqual(m.classify_failure(b"unrecognized synthetic text"), "OTHER")

    def test_home_tar_regular(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/"home.tar"
            with tarfile.open(p,"w") as a:
                t=tarfile.TarInfo("./fixture.md");t.size=1;a.addfile(t,io.BytesIO(b"x"))
            m.validate_home_tar(p)

if __name__=="__main__":
    unittest.main()
