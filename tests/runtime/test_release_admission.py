import importlib.util
import pathlib
import unittest

p = pathlib.Path(__file__).resolve().parents[2] / "runtime/release-admission.py"
spec = importlib.util.spec_from_file_location("release_admission", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.r = {"tag_name":"v0.60.881.0","draft":False,"prerelease":False,"body":"Improved search."}
        self.p = [{"name":"sha256:"+"a"*64,"metadata":{"container":{"tags":["0.60.881.0"]}}}]

    def assess(self, r=None, p=None, current="0.60.865.0"):
        return m.assess(current, self.r if r is None else r, self.p if p is None else p)

    def test_clean_candidate_only_permits_clone(self):
        self.assertEqual(self.assess()["status"],"ELIGIBLE_FOR_CLONE")
        self.assertEqual(self.assess()["digest"],"sha256:"+"a"*64)

    def test_prerelease_and_draft(self):
        for change in ({"draft":True},{"prerelease":True},{"tag_name":"v1;invalid"}):
            self.assertEqual(self.assess(self.r|change)["status"],"BLOCKED")

    def test_numeric_no_downgrade(self):
        for current in ("0.60.881.0","0.60.1000.0"):
            self.assertEqual(self.assess(current=current)["status"],"NO_UPDATE")

    def test_risk_and_empty_notes(self):
        for body in ("### Known issues\nPotential deletion.", "A purge can remove more than preview shows.", "Some exclusions have no effect.", "", None):
            self.assertEqual(self.assess(self.r|{"body":body})["status"],"BLOCKED")

    def test_not_published(self):
        self.assertEqual(self.assess(p=[])["status"],"BLOCKED")

    def test_registry_ambiguity_or_bad_digest(self):
        for p in (self.p+self.p,[{"name":"latest","metadata":{"container":{"tags":["0.60.881.0"]}}}], [{"metadata":None}]):
            self.assertEqual(self.assess(p=p)["status"],"BLOCKED")

if __name__ == "__main__":
    unittest.main()
