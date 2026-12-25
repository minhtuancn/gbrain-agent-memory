from types import SimpleNamespace
import json
import pathlib
import tempfile
import unittest
from unittest.mock import Mock

import importlib.util
p=pathlib.Path(__file__).resolve().parents[2]/"runtime/gbrain-candidate-lab.py"
spec=importlib.util.spec_from_file_location("candidate_lab",p)
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
OLD="sha256:"+"a"*64
NEW="sha256:"+"b"*64
OLD_ID="sha256:"+"c"*64
NEW_ID="sha256:"+"d"*64
PG="pgvector/pgvector@sha256:"+"e"*64
VERSION="999.1.2.3"
ENV={"GITHUB_ACTIONS":"true","RUNNER_ENVIRONMENT":"github-hosted","GITHUB_EVENT_NAME":"workflow_dispatch",
     "GITHUB_REPOSITORY":"minhtuancn/gbrain-agent-memory","GITHUB_REF":"refs/heads/main",
     "LAB_CANDIDATE_VERSION":VERSION,"LAB_CANDIDATE_DIGEST":NEW,"LAB_BASELINE_DIGEST":OLD,
     "LAB_PGVECTOR_IMAGE":PG}

class FakeLab:
    def __init__(self, pg=PG, fail=None):
        self.pg=pg
        self.fail=fail
        self.run_id="test"
        self.containers=[]
        self.stage="init"
        self.events=[]
    def pair(self, role, *, image_id, version):
        self.events.append(("pair",role,image_id,version))
        app="gbrain-baseline-test-"+role+"-app"
        self.containers.append(app)
        return role+"-db",app
    def seed(self, app):
        self.events.append(("seed",app))
        return "fixture-read-only"
    def probe(self, app, token, *, version):
        self.events.append(("probe",app,version,token))
        if "candidate" in app and self.fail=="probe":
            raise m.base.Blocked("PROBE_FAILED")
    def g(self, app, *args):
        self.events.append(("g",app,*args))
        if args==("apply-migrations",):
            if self.fail=="migration":
                raise m.base.Blocked("MIGRATION_FAILED")
            if self.fail=="tamper":
                self.dump.write_bytes(b"modified")
            return b""
        if "candidate" in app and self.fail=="data":
            return m.base.MARKER.encode()+b" different"
        return m.base.MARKER.encode()
    def backup(self, db, app, directory):
        self.events.append(("backup",db,app))
        self.dump=directory/"database.dump"
        self.home=directory/"brain.tar"
        self.dump.write_bytes(b"dump")
        self.home.write_bytes(b"home")
        return self.dump,self.home
    def restore(self, db, app, dump, home, *, verify_cli=True):
        self.events.append(("restore",db,app,verify_cli,dump.read_bytes(),home.read_bytes()))
    def fence(self,app):
        self.events.append(("fence",app))
        if self.fail=="fence":
            raise m.base.Blocked("FENCE_FAILED")
    def run(self, *args):
        self.events.append(("run",*args))
        table = b"CREATE TABLE fixture (id integer);\n"
        if args[1] == "candidate-db" or (args[1] == "rollback-db" and self.fail=="schema"):
            table += b"CREATE TABLE changed (id integer);\n"
        return SimpleNamespace(stdout=b"\\restrict random123\n"+table+b"\\unrestrict random123\n")
    def cleanup(self):
        return self.fail!="cleanup"

class CandidateTests(unittest.TestCase):
    def test_guard_and_exact_inputs(self):
        self.assertEqual(m.inputs(ENV),(VERSION,NEW,OLD,PG))
        for key,value in (("RUNNER_ENVIRONMENT","self-hosted"),("GITHUB_EVENT_NAME","pull_request"),
                          ("GITHUB_REF","refs/heads/feature"),("LAB_CANDIDATE_DIGEST",OLD),
                          ("LAB_BASELINE_DIGEST","latest"),("LAB_CANDIDATE_VERSION",m.base.VERSION),
                          ("LAB_PGVECTOR_IMAGE","pgvector/pgvector:pg16")):
            factory=Mock()
            review=Mock()
            out=m.execute(dict(ENV,**{key:value}),factory,review)
            self.assertEqual(out["status"],"BLOCKED")
            self.assertFalse(out["deployment_allowed"])
            factory.assert_not_called()
            review.assert_not_called()
    def test_live_block_before_registry_and_docker(self):
        check=Mock(return_value={"status":"BLOCKED","reason":"UPSTREAM_RISK_REVIEW_REQUIRED"})
        resolve=Mock()
        factory=Mock()
        out=m.execute(ENV,factory,lambda *a:m.live_review(*a,check=check,resolve=resolve))
        self.assertEqual(out["reason"],"LIVE_UPSTREAM_NOT_ELIGIBLE")
        resolve.assert_not_called()
        factory.assert_not_called()
    def test_live_binding_changes(self):
        check=Mock(return_value={"status":"ELIGIBLE_FOR_CLONE","version":VERSION,"digest":NEW})
        resolve=Mock(return_value={"name":OLD})
        m.live_review(VERSION,NEW,OLD,check,resolve)
        for changed in ({"version":"999.1.2.4"},{"digest":OLD},{"status":"NO_UPDATE"}):
            bad=Mock(return_value={**check.return_value,**changed})
            with self.assertRaises(m.base.Blocked):
                m.live_review(VERSION,NEW,OLD,bad,resolve)
        with self.assertRaises(m.base.Blocked):
            m.live_review(VERSION,NEW,OLD,check,Mock(return_value={"name":NEW}))
    def test_actual_image_manifest_config_identity(self):
        ref=m.REPO+"@"+NEW
        meta={"RepoDigests":[ref],"Id":NEW_ID,"Os":"linux","Architecture":"amd64",
              "Config":{"User":"10001:10001","Entrypoint":["/usr/bin/tini","--"],"WorkingDir":"/brain",
                        "Env":["HOME=/brain","GBRAIN_HOME=/brain"],
                        "Labels":{"org.opencontainers.image.version":VERSION,"io.gbrain.archive.sha256":"f"*64}}}
        self.assertEqual(m.inspect_image(meta,ref,VERSION),NEW_ID)
        for changed in ({"RepoDigests":[m.REPO+"@"+OLD]},{"Id":"latest"},{"Architecture":"arm64"},
                        {"Config":{**meta["Config"],"User":"root"}},
                        {"Config":{**meta["Config"],"Volumes":{"/data":{}}}},
                        {"Config":{**meta["Config"],"Env":["UNEXPECTED=fixture"]}}):
            with self.assertRaises(m.base.Blocked):
                m.inspect_image({**meta,**changed},ref,VERSION)
    def test_reference_archive_mode_and_local_id_binding(self):
        archive="f"*64
        env=dict(ENV,LAB_BASELINE_DIGEST="",LAB_BASELINE_ARCHIVE_SHA256=archive)
        self.assertEqual(m.inputs(env),(VERSION,NEW,"",PG))
        with self.assertRaises(m.base.Blocked):
            m.inputs(dict(env,LAB_BASELINE_DIGEST=OLD))
        resolve=Mock()
        m.live_review(VERSION,NEW,"",Mock(return_value={"status":"ELIGIBLE_FOR_CLONE",
                    "version":VERSION,"digest":NEW}),resolve)
        resolve.assert_not_called()
        factory=Mock()
        out=m.execute(env,factory,Mock())
        self.assertEqual(out["reason"],"REFERENCE_IMAGE_ID_REQUIRED")
        factory.assert_not_called()
        meta={"Id":OLD_ID,"Os":"linux","Architecture":"amd64",
              "Config":{"User":"10001:10001","Entrypoint":["/usr/bin/tini","--"],"WorkingDir":"/brain",
                        "Env":["HOME=/brain","GBRAIN_HOME=/brain"],
                        "Labels":{"org.opencontainers.image.version":m.base.VERSION,
                                  "io.gbrain.archive.sha256":archive}}}
        lab=Mock()
        lab.run.return_value=SimpleNamespace(stdout=json.dumps([meta]).encode())
        self.assertEqual(m.local_reference(lab,OLD_ID,archive),OLD_ID)
        lab.run.assert_called_once_with("image","inspect",OLD_ID)
        with self.assertRaises(m.base.Blocked):
            m.local_reference(lab,OLD_ID,"0"*64)
        with self.assertRaises(m.base.Blocked):
            m.local_reference(lab,NEW_ID,archive)

    def test_executor_output_and_cleanup_failure(self):
        class Executor(FakeLab):
            def run(self,*args,**kwargs):
                if args[0]=="pull":
                    self.events.append(args)
                    return SimpleNamespace(stdout=b"")
                if args[:2]==("image","inspect"):
                    selected=args[2]
                    baseline=selected.endswith(OLD)
                    meta={"RepoDigests":[selected],"Id":OLD_ID if baseline else NEW_ID,
                          "Os":"linux","Architecture":"amd64","Config":{"User":"10001:10001","Entrypoint":["/usr/bin/tini","--"],
                          "WorkingDir":"/brain","Env":["HOME=/brain","GBRAIN_HOME=/brain"],
                          "Labels":{"org.opencontainers.image.version":m.base.VERSION if baseline else VERSION,
                                    "io.gbrain.archive.sha256":"f"*64}}}
                    return SimpleNamespace(stdout=json.dumps([meta]).encode())
                return super().run(*args)
        for fail in (None,"cleanup"):
            lab=Executor(fail=fail)
            out=m.execute(ENV,lambda pg:lab,Mock())
            self.assertEqual(out["status"],"BLOCKED" if fail else "SYNTHETIC_GBRAIN_MIGRATION_ROLLBACK_PASS")
            self.assertEqual(out["baseline_registry_digest"],OLD)
            self.assertEqual(out["candidate_registry_digest"],NEW)
            self.assertFalse(out["deployment_allowed"])
            self.assertFalse(out["production_backup_tested"])
            self.assertTrue(out["synthetic_only"])
            self.assertEqual(out["cleanup"],not fail)
            self.assertEqual([x[-1] for x in lab.events if x[0]=="pull"],
                             [m.REPO+"@"+OLD,m.REPO+"@"+NEW,PG])
    def run_fixture(self, fail=None, review=None):
        lab=FakeLab(fail=fail)
        with tempfile.TemporaryDirectory() as tmp:
            out=m.rehearse(lab,VERSION,OLD_ID,NEW_ID,pathlib.Path(tmp),review or Mock())
        return out,lab.events
    def test_migrate_and_rollback_fresh_digest_and_bytes(self):
        out,events=self.run_fixture()
        self.assertEqual(out["status"],"SYNTHETIC_GBRAIN_MIGRATION_ROLLBACK_PASS")
        self.assertTrue(out["candidate_migration_tested"])
        self.assertTrue(out["rollback_tested"])
        self.assertEqual(out["baseline_schema_sha256"],out["rollback_schema_sha256"])
        self.assertNotEqual(out["baseline_schema_sha256"],out["candidate_schema_sha256"])
        self.assertEqual([x for x in events if x[0]=="pair"],
                         [("pair","source",OLD_ID,m.base.VERSION),("pair","candidate",NEW_ID,VERSION),
                          ("pair","rollback",OLD_ID,m.base.VERSION)])
        restores=[x for x in events if x[0]=="restore"]
        self.assertEqual([x[3:] for x in restores],[(False,b"dump",b"home"),(True,b"dump",b"home")])
        candidate_app=restores[0][2]
        self.assertLess(events.index(restores[0]),events.index(("g",candidate_app,"apply-migrations")))
        fence=events.index(("fence",candidate_app))
        self.assertLess(fence,events.index(restores[1]))
    def test_failure_rolls_back_never_retries_or_passes(self):
        for failure in ("migration","probe","data"):
            out,events=self.run_fixture(failure)
            self.assertEqual(out["status"],"BLOCKED")
            self.assertFalse(out["candidate_migration_tested"])
            self.assertTrue(out["rollback_tested"])
            self.assertEqual(sum(x[-1]=="apply-migrations" for x in events),1)
    def test_corrupted_backup_or_missing_fence_blocks_rollback(self):
        for failure in ("tamper","fence"):
            out,events=self.run_fixture(failure)
            self.assertEqual(out["status"],"BLOCKED")
            self.assertFalse(out["rollback_tested"])
            self.assertFalse(any(x[:2]==("pair","rollback") for x in events))
    def test_rollback_schema_drift_blocks(self):
        out,events=self.run_fixture("schema")
        self.assertEqual(out["status"],"BLOCKED")
        self.assertFalse(out["rollback_tested"])
        self.assertEqual(out["rollback_error"],"ROLLBACK_SCHEMA_CHANGED")
    def test_gate_rechecked_before_migration(self):
        review=Mock(side_effect=[None,m.base.Blocked("LIVE_UPSTREAM_NOT_ELIGIBLE")])
        out,events=self.run_fixture(review=review)
        self.assertEqual(out["status"],"BLOCKED")
        self.assertTrue(out["rollback_tested"])
        self.assertFalse(any(x[-1]=="apply-migrations" for x in events))
    def test_same_runtime_id_rejected(self):
        lab=FakeLab()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(m.base.Blocked):
                m.rehearse(lab,VERSION,OLD_ID,OLD_ID,pathlib.Path(tmp),Mock())
        self.assertEqual(lab.events,[])

if __name__=="__main__":
    unittest.main()
