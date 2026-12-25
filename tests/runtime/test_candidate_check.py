import hashlib
import http.client
import importlib.util
import json
import pathlib
import unittest
import urllib.error
import urllib.parse

p = pathlib.Path(__file__).resolve().parents[2] / "runtime/candidate-check.py"
spec = importlib.util.spec_from_file_location("candidate_check", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class CandidateTests(unittest.TestCase):
    def setUp(self):
        self.release = {"tag_name": "v0.60.886.0", "draft": False,
                        "prerelease": False, "body": "Improved search."}
        self.media = m.MEDIA_TYPES[1]
        self.manifest = json.dumps({"schemaVersion": 2, "mediaType": self.media}).encode()
        self.digest = "sha256:" + hashlib.sha256(self.manifest).hexdigest()
        self.calls = []
        self.bad_digest = False

    def fake_get(self, url, headers):
        self.calls.append((url, headers))
        if url == m.RELEASE_URL:
            return json.dumps(self.release).encode(), {}
        if url.startswith(m.REGISTRY + "/token?"):
            return b'{"token":"anonymous-test-token"}', {}
        if url.endswith("/manifests/0.60.886.0"):
            self.assertEqual(headers["Authorization"], "Bearer anonymous-test-token")
            return self.manifest, {"Docker-Content-Digest": "sha256:" + "f" * 64 if self.bad_digest else self.digest,
                                   "Content-Type": self.media}
        if url == "http://test-brain/health":
            return b'{"status":"ok","version":"0.60.865.0","build":{"restart_pending":false}}', {}
        raise AssertionError("unexpected endpoint")

    def test_anonymous_verified_manifest_is_clone_only(self):
        result = m.check("0.60.865.0", get=self.fake_get)
        self.assertEqual(result["status"], "ELIGIBLE_FOR_CLONE")
        self.assertEqual(result["digest"], self.digest)
        self.assertEqual(len(self.calls), 3)
        self.assertNotIn("Authorization", self.calls[0][1])
        self.assertNotIn("Authorization", self.calls[1][1])

    def test_risk_gate_never_contacts_registry(self):
        self.release["body"] = "Known issues: purge can remove more than expected."
        result = m.check("0.60.865.0", get=self.fake_get)
        self.assertEqual(result["reason"], "UPSTREAM_RISK_REVIEW_REQUIRED")
        self.assertEqual(len(self.calls), 1)

    def test_digest_mismatch(self):
        self.bad_digest = True
        result = m.check("0.60.865.0", get=self.fake_get)
        self.assertEqual(result["reason"], "REGISTRY_MANIFEST_UNVERIFIED")

    def test_no_update(self):
        self.assertEqual(m.check("0.60.886.0", get=self.fake_get)["status"], "NO_UPDATE")
        self.assertEqual(len(self.calls), 1)

    def test_health_source(self):
        self.assertEqual(m.check(health_url="http://test-brain/health", get=self.fake_get)["status"], "ELIGIBLE_FOR_CLONE")
        self.assertEqual(len(self.calls), 4)

    def test_invalid_health_endpoint(self):
        credential_url = urllib.parse.urlunsplit(("http", "dummy:fixture@example.invalid", "/health", "", ""))
        for url in ("file:///health", credential_url, "https://host/health?key=value"):
            self.assertEqual(m.check(health_url=url, get=self.fake_get)["reason"], "CURRENT_VERSION_UNVERIFIED")
        self.assertEqual(self.calls, [])

    def test_transport_failure_is_blocked(self):
        def fail(url, headers):
            raise urllib.error.URLError("not logged")
        self.assertEqual(m.check("0.60.865.0", get=fail)["reason"], "UPSTREAM_UNAVAILABLE_OR_INVALID")

    def test_truncated_transport_is_blocked(self):
        def fail(url, headers):
            raise http.client.IncompleteRead(b"partial")
        self.assertEqual(m.check("0.60.865.0", get=fail)["reason"], "UPSTREAM_UNAVAILABLE_OR_INVALID")

    def test_restart_pending_blocks(self):
        def pending(url, headers):
            return b'{"status":"ok","version":"0.60.865.0","build":{"restart_pending":true}}', {}
        self.assertEqual(m.check(health_url="http://test-brain/health", get=pending)["reason"], "CURRENT_VERSION_UNVERIFIED")

if __name__ == "__main__":
    unittest.main()
