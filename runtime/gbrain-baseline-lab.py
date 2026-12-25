#!/usr/bin/env python3
"""Hosted-only keyless baseline recovery; never runs a new candidate."""
import hashlib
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

VERSION = "0.60.865.0"
TAG = "local/gbrain-baseline:" + VERSION
PG_IMAGE = re.compile(r"(?:docker\.io/)?pgvector/pgvector@sha256:[a-f0-9]{64}")
TOKEN = re.compile(r"^\s{2}([A-Za-z0-9_-]{32,256})\s*$", re.M)
LABEL = "gbrain.baseline.run"
MARKER = "Synthetic baseline recovery canary Q7R4"
SLUG = "baseline-canary"
URL = "http://127.0.0.1:3131"
# Explicit TLS disable only on the synthetic internal network, no real credentials.
LAB_DB = "gbrain_fixture"
LAB_DB_URL = "postgresql://postgres@db:5432/gbrain_fixture?sslmode=disable"
LIMIT = 64 * 1024 * 1024

class Blocked(Exception):
    pass

def require(ok, reason):
    if not ok:
        raise Blocked(reason)

def guard(env, pg):
    require(env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_EVENT_NAME") == "pull_request"
            and env.get("GITHUB_REPOSITORY") == "minhtuancn/gbrain-agent-memory", "HOSTED_BASELINE_ONLY")
    require(bool(PG_IMAGE.fullmatch(pg)), "PINNED_PGVECTOR_IMAGE_REQUIRED")

def parse_token(raw):
    found = TOKEN.findall(raw)
    require(len(found) == 1, "FIXTURE_TOKEN_PARSE_FAILED")
    return found[0]

def http_response(raw):
    h, sep, body = raw.partition(b"\r\n\r\n")
    require(bool(sep), "HTTP_RESPONSE_INVALID")
    lines = h.decode("iso-8859-1").split("\r\n")
    require(bool(re.match(r"HTTP/\S+ \d{3}(?: |$)", lines[0])), "HTTP_STATUS_INVALID")
    headers = {}
    for line in lines[1:]:
        name, colon, val = line.partition(":")
        require(bool(colon), "HTTP_HEADER_INVALID")
        headers[name.lower()] = val.strip()
    return int(lines[0].split()[1]), headers, body

def rpc_result(body, request_id):
    require(len(body) <= 4*1024*1024, "MCP_RESPONSE_TOO_LARGE")
    if body.lstrip().startswith(b"{"):
        messages = [json.loads(body)]
    else:
        messages = [json.loads(line[5:].strip()) for line in body.splitlines()
                    if line.startswith(b"data:") and line[5:].strip()]
    matches = [x for x in messages if isinstance(x, dict) and x.get("id") == request_id]
    require(len(matches) == 1 and "error" not in matches[0] and isinstance(matches[0].get("result"), dict), "MCP_RPC_FAILED")
    return matches[0]["result"]

def validate_home_tar(path):
    require(0 < path.stat().st_size <= LIMIT, "HOME_ARCHIVE_LIMIT")
    total = 0
    seen = set()
    with tarfile.open(path, "r:") as tar:
        for m in tar:
            pure = pathlib.PurePosixPath(m.name)
            require(not pure.is_absolute() and ".." not in pure.parts and str(pure) not in seen, "HOME_ARCHIVE_PATH_INVALID")
            require(m.isfile() or m.isdir(), "HOME_ARCHIVE_TYPE_INVALID")
            require(m.size >= 0, "HOME_ARCHIVE_SIZE_INVALID")
            seen.add(str(pure))
            total += m.size
            require(total <= LIMIT and len(seen) <= 10000, "HOME_ARCHIVE_LIMIT")
    require(bool(seen), "HOME_ARCHIVE_EMPTY")

def file_hash(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def classify_failure(raw):
    # Fixed categories only, never log command output or generated tokens.
    data = raw.lower()
    for reason, fragments in (("TLS", (b"ssl", b"tls", b"certificate")),
                              ("NETWORK", (b"econnrefused", b"enotfound", b"connection refused", b"timeout")),
                              ("AUTH", (b"authentication", b"password")),
                              ("PGVECTOR", (b"pgvector", b"extension")),
                              ("CONFIG", (b"unknown flag", b"config", b"require")),
                              ("NOT_FOUND", (b"not found", b"no page")),
                              ("PERMISSION", (b"permission", b"denied"))):
        if any(x in data for x in fragments):
            return reason
    return "OTHER"

class Lab:
    def __init__(self, pg):
        self.pg = pg
        self.run_id = uuid.uuid4().hex[:20]
        self.containers, self.networks = [], []
        self.prefix = ["docker", "--host", "unix:///var/run/docker.sock"]
        self.stage = "initialize"
        self.brain = None

    def run(self, *args, data=None, output=None, allowed=False, timeout=120):
        p = subprocess.run(self.prefix + list(args), input=data,
                           stdout=output if output is not None else subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout, check=False)
        if p.returncode != 0 and not allowed:
            raise Blocked(f"{self.stage}:DOCKER_{args[0].upper()}_{p.returncode}:{classify_failure(p.stderr)}")
        return p

    def resolve_brain(self):
        self.stage = "verify_baseline_image"
        meta = json.loads(self.run("image", "inspect", TAG).stdout)[0]
        self.brain = meta.get("Id")
        require(isinstance(self.brain, str) and bool(re.fullmatch(r"sha256:[a-f0-9]{64}", self.brain)), "BASELINE_IMAGE_ID_INVALID")
        labels = meta.get("Config", {}).get("Labels", {})
        require(labels.get("org.opencontainers.image.version") == VERSION and
                bool(re.fullmatch(r"[a-f0-9]{64}", labels.get("io.gbrain.archive.sha256", ""))), "VERIFIED_BASELINE_BUILD_LABELS_MISSING")
        return self.brain

    def pair(self, role, *, image_id=None, version=VERSION):
        require(role in ("source", "restore", "candidate", "rollback"), "INVALID_ROLE")
        image_id = self.brain if image_id is None else image_id
        require(isinstance(image_id, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", image_id), "IMAGE_ID_REQUIRED")
        net = f"gbrain-baseline-{self.run_id}-{role}"
        self.networks.append(net)
        self.run("network", "create", "--internal", "--label", LABEL+"="+self.run_id, net)
        meta = json.loads(self.run("network", "inspect", net).stdout)[0]
        require(meta.get("Internal") is True, "LAB_NETWORK_NOT_INTERNAL")
        pg, brain = net+"-db", net+"-app"
        self.containers.append(pg)
        self.run("run", "-d", "--pull", "never", "--name", pg, "--label", LABEL+"="+self.run_id,
                 "--network", net, "--network-alias", "db", "--memory", "768m", "--cpus", "1",
                 "--pids-limit", "128", "--security-opt", "no-new-privileges",
                 "--env", "POSTGRES_HOST_AUTH_METHOD=trust", "--env", "POSTGRES_DB="+LAB_DB, self.pg)
        for _ in range(50):
            ready = self.run("exec", pg, "sh", "-c",
                             'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres -d gbrain_fixture',
                             allowed=True, timeout=5)
            if ready.returncode == 0:
                break
            time.sleep(1)
        else:
            raise Blocked("FIXTURE_DB_NOT_READY")
        self.containers.append(brain)
        self.run("run", "-d", "--pull", "never", "--name", brain, "--label", LABEL+"="+self.run_id,
                 "--network", net, "--memory", "1536m", "--cpus", "1.5", "--pids-limit", "128",
                 "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                 "--env", "GBRAIN_TELEMETRY=off", "--env", "GBRAIN_SWEEP=0",
                 image_id, "sleep", "infinity")
        app_meta = json.loads(self.run("inspect", brain).stdout)[0]
        require(app_meta.get("Image") == image_id, "RUNNING_IMAGE_ID_MISMATCH")
        host = app_meta.get("HostConfig", {})
        config = app_meta.get("Config", {})
        require(host.get("NetworkMode") == net and host.get("Privileged") is False
                and not host.get("PortBindings") and not app_meta.get("Mounts")
                and not host.get("Binds") and config.get("User") == "10001:10001",
                "APP_ISOLATION_NOT_VERIFIED")
        actual = json.loads(self.run("network", "inspect", net).stdout)[0]
        require({x.get("Name") for x in actual.get("Containers", {}).values()} == {pg, brain}, "UNEXPECTED_NETWORK_MEMBER")
        require(self.run("exec", brain, "gbrain", "--version").stdout.decode().strip() == "gbrain "+version, "LAB_VERSION_MISMATCH")
        return pg, brain

    def g(self, app, *args, data=None):
        require(app in self.containers, "UNOWNED_APP")
        return self.run("exec", "-i", app, "gbrain", *args, data=data).stdout

    def seed(self, app):
        self.stage = "seed_init"
        self.g(app, "init", "--url", LAB_DB_URL, "--no-embedding", "--non-interactive", "--json")
        self.stage = "seed_disable_upgrade"
        self.g(app, "config", "set", "self_upgrade.mode", "off")
        self.stage = "seed_file"
        self.run("exec", "-i", app, "sh", "-c", "mkdir -p /brain/fixture && cat > /brain/fixture/baseline-canary.md",
                 data=("# Baseline canary\n\n"+MARKER+"\n").encode())
        self.stage = "seed_import"
        self.g(app, "import", "/brain/fixture", "--no-embed")
        self.stage = "seed_cli_read"
        require(MARKER in self.g(app, "get", SLUG).decode(), "CLI_CANARY_MISSING")
        self.stage = "seed_mint_read_token"
        return parse_token(self.g(app, "auth", "create", "fixture-reader", "--scopes", "read").decode())

    def http(self, app, path, *, payload=None, token=None, session=None, protocol=None):
        require(app in self.containers and path in ("/health", "/mcp"), "HTTP_SCOPE_INVALID")
        args = ["exec", "-i", app, "curl", "--silent", "--show-error", "--include",
                "--max-time", "15", "--noproxy", "*", "--config", "-", URL+path]
        config = []
        if token is not None:
            require(re.fullmatch(r"[A-Za-z0-9_-]{32,256}", token), "TOKEN_INVALID")
            config.append('header = "Authorization: Bearer '+token+'"')
        if session:
            require(re.fullmatch(r"[A-Za-z0-9_.:-]{1,256}", session), "MCP_SESSION_INVALID")
            config.append('header = "Mcp-Session-Id: '+session+'"')
        if protocol:
            require(re.fullmatch(r"\d{4}-\d{2}-\d{2}", protocol), "MCP_PROTOCOL_INVALID")
            config.append('header = "MCP-Protocol-Version: '+protocol+'"')
        if payload is not None:
            config += ['request = "POST"', 'header = "Content-Type: application/json"',
                       'header = "Accept: application/json, text/event-stream"',
                       "data-binary = "+json.dumps(json.dumps(payload, separators=(",",":")))]
        raw = self.run(*args, data=("\n".join(config)+"\n").encode(), timeout=20).stdout
        return http_response(raw)

    def probe(self, app, token, *, version=VERSION):
        self.stage = "http_mcp_probe"
        self.run("exec", "-d", app, "gbrain", "serve", "--http", "--port", "3131", "--bind", "127.0.0.1",
                 "--surface", "full", "--suppress-bootstrap-token")
        for _ in range(45):
            try:
                status, _, body = self.http(app, "/health")
                h = json.loads(body)
                if (status == 200 and isinstance(h, dict) and h.get("status") == "ok"
                        and h.get("version") == version and h.get("engine") == "postgres"
                        and isinstance(h.get("build", {}), dict)
                        and h.get("build", {}).get("restart_pending", False) is False):
                    break
            except (Blocked, ValueError, subprocess.SubprocessError):
                pass
            time.sleep(1)
        else:
            raise Blocked("BASELINE_HEALTH_NOT_READY")
        init = {"jsonrpc":"2.0","id":1,"method":"initialize","params":{
            "protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"fixture","version":"1"}}}
        status, _, _ = self.http(app, "/mcp", payload=init)
        require(status in (401,403), "MCP_UNAUTHENTICATED_NOT_DENIED")
        status, headers, body = self.http(app, "/mcp", payload=init, token=token)
        require(status == 200, "MCP_INITIALIZE_HTTP_FAILED")
        result = rpc_result(body, 1)
        protocol = result.get("protocolVersion")
        require(isinstance(protocol, str), "MCP_PROTOCOL_MISSING")
        session = headers.get("mcp-session-id")
        status, _, _ = self.http(app, "/mcp", payload={"jsonrpc":"2.0","method":"notifications/initialized"},
                                 token=token, session=session, protocol=protocol)
        require(status in (200,202,204), "MCP_INITIALIZED_FAILED")
        status, _, body = self.http(app, "/mcp", payload={"jsonrpc":"2.0","id":2,"method":"tools/list"},
                                    token=token, session=session, protocol=protocol)
        require(status == 200, "MCP_TOOLS_LIST_HTTP_FAILED")
        tools = rpc_result(body, 2).get("tools", [])
        require(any(x.get("name") == "get_page" for x in tools if isinstance(x, dict)), "MCP_GET_PAGE_MISSING")
        status, _, body = self.http(app, "/mcp", payload={"jsonrpc":"2.0","id":3,"method":"tools/call",
                                    "params":{"name":"get_page","arguments":{"slug":SLUG}}},
                                    token=token, session=session, protocol=protocol)
        require(status == 200, "MCP_GET_PAGE_HTTP_FAILED")
        res = rpc_result(body, 3)
        require(res.get("isError") is not True and MARKER in json.dumps(res), "MCP_CANARY_MISSING")

    def fence(self, app):
        require(app in self.containers, "UNOWNED_APP")
        self.run("stop", "-t", "15", app)
        require(self.run("inspect", "--format", "{{.State.Running}}", app).stdout.strip() == b"false",
                "FIXTURE_WRITE_FENCE_NOT_VERIFIED")

    def backup(self, pg, app, directory):
        self.stage = "fenced_backup"
        self.fence(app)
        dump, home = directory/"database.dump", directory/"brain.tar"
        with dump.open("xb") as f:
            self.run("exec", pg, "pg_dump", "-U", "postgres", "-d", LAB_DB,
                     "-F", "c", "--no-owner", "--no-privileges", output=f)
        require(0 < dump.stat().st_size <= LIMIT, "FIXTURE_DUMP_LIMIT")
        with home.open("xb") as f:
            self.run("cp", app+":/brain/.", "-", output=f)
        validate_home_tar(home)
        return dump, home

    def restore(self, pg, app, dump, home, *, verify_cli=True):
        self.stage = "baseline_restore"
        self.run("exec", "-i", pg, "pg_restore", "-U", "postgres", "-d", LAB_DB, "--exit-on-error",
                 "--no-owner", "--no-privileges", data=dump.read_bytes())
        validate_home_tar(home)
        self.run("cp", "-a", "-", app+":/brain", data=home.read_bytes())
        if verify_cli:
            require(MARKER in self.g(app, "get", SLUG).decode(), "RESTORED_CLI_CANARY_MISSING")

    def cleanup(self):
        ok = True
        for kind, values in (("container", reversed(self.containers)), ("network", reversed(self.networks))):
            for name in values:
                try:
                    p = self.run(kind, "inspect", name, allowed=True, timeout=20)
                    if p.returncode != 0:
                        ok = False
                        continue
                    obj = json.loads(p.stdout)[0]
                    labels = obj.get("Labels", {}) if kind == "network" else obj.get("Config",{}).get("Labels",{})
                    if labels.get(LABEL) != self.run_id:
                        ok = False
                        continue
                    cmd = ["network","rm",name] if kind == "network" else ["rm","-f","-v",name]
                    ok = self.run(*cmd, allowed=True, timeout=30).returncode == 0 and ok
                except (OSError, ValueError, subprocess.SubprocessError, Blocked):
                    ok = False
        return ok

def main():
    pg = os.environ.get("BASELINE_PGVECTOR_IMAGE", "")
    try:
        guard(os.environ, pg)
    except Blocked as exc:
        print(json.dumps({"status":"BLOCKED","reason":str(exc),"deployment_allowed":False}))
        return 2
    lab = Lab(pg)
    result = {"status":"BLOCKED","reason":"NOT_COMPLETE"}
    try:
        brain_id = lab.resolve_brain()
        with tempfile.TemporaryDirectory(prefix="gbrain-baseline-") as tmp:
            lab.stage = "source_pair"
            source_db, source_app = lab.pair("source")
            token = lab.seed(source_app)
            lab.probe(source_app, token)
            dump, home = lab.backup(source_db, source_app, pathlib.Path(tmp))
            hashes = {p.name:file_hash(p) for p in (dump,home)}
            lab.stage = "restore_pair"
            restore_db, restore_app = lab.pair("restore")
            lab.restore(restore_db, restore_app, dump, home)
            lab.probe(restore_app, token)
            require({p.name:file_hash(p) for p in (dump,home)} == hashes, "BACKUP_BYTES_CHANGED")
        result = {"status":"GBRAIN_BASELINE_RESTORE_PASS","version":VERSION,"image_id":brain_id,
                  "postgres_image":pg,"backup_hashes":hashes,"http":True,"mcp":True,
                  "anonymous_denied":True,"restored_canary":True,"fixture_fence":True}
    except (Blocked, OSError, ValueError, subprocess.SubprocessError, tarfile.TarError) as exc:
        result = {"status":"BLOCKED","stage":lab.stage,"reason":str(exc) if isinstance(exc,Blocked) else type(exc).__name__}
    finally:
        cleanup = lab.cleanup()
    if not cleanup:
        result["status"] = "BLOCKED"
        result["cleanup_reason"] = "OWNED_CLEANUP_UNVERIFIED"
    result.update({"cleanup":cleanup,"deployment_allowed":False,"candidate_migration_tested":False,
                   "production_backup_tested":False})
    print(json.dumps(result,sort_keys=True))
    return 0 if result["status"] == "GBRAIN_BASELINE_RESTORE_PASS" else 2

if __name__ == "__main__":
    sys.exit(main())
