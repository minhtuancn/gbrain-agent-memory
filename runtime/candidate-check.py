#!/usr/bin/env python3
"""Read-only candidate check for a native scheduler; no deploy capability."""
import argparse
import hashlib
import http.client
import importlib.util
import json
import pathlib
import sys
import urllib.error
import urllib.parse
import urllib.request

RELEASE_URL = "https://api.github.com/repos/garrytan/gbrain/releases/latest"
REPOSITORY = "minhtuancn/gbrain-agent-memory-runtime"
REGISTRY = "https://ghcr.io"
MEDIA_TYPES = (
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
)
MAX_BYTES = 2 * 1024 * 1024
_spec = importlib.util.spec_from_file_location("release_admission", pathlib.Path(__file__).with_name("release-admission.py"))
admission = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(admission)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class CheckError(Exception):
    pass


def fetch(url, headers=None):
    request = urllib.request.Request(url, headers={
        "User-Agent": "gbrain-runtime-candidate-check/1",
        **(headers or {}),
    }, method="GET")
    # Do not forward an anonymous registry bearer to another origin.
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(request, timeout=10) as response:
        if response.status != 200:
            raise CheckError("unexpected status")
        data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise CheckError("response too large")
        return data, response.headers


def current_from_health(url, get=fetch):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or parsed.path != "/health" or parsed.query or parsed.fragment):
        raise CheckError("invalid health endpoint")
    data, _ = get(url, {"Accept": "application/json"})
    health = json.loads(data)
    if not isinstance(health, dict) or health.get("status") != "ok":
        raise CheckError("unhealthy runtime")
    build = health.get("build", {})
    if not isinstance(build, dict) or build.get("restart_pending", False) is not False:
        raise CheckError("runtime restart pending")
    if build.get("version") not in (None, health.get("version")):
        raise CheckError("runtime version inconsistent")
    if build.get("installed_version") not in (None, health.get("version")):
        raise CheckError("installed version inconsistent")
    admission.version(health.get("version"))
    return health["version"]


def resolve_registry(candidate, get=fetch):
    admission.version(candidate)
    query = urllib.parse.urlencode({
        "service": "ghcr.io", "scope": f"repository:{REPOSITORY}:pull",
    })
    raw, _ = get(f"{REGISTRY}/token?{query}", {"Accept": "application/json"})
    payload = json.loads(raw)
    token = payload.get("token") if isinstance(payload, dict) else None
    if not isinstance(token, str) or not token or len(token) > 16384 or any(c.isspace() for c in token):
        raise CheckError("invalid anonymous registry response")
    raw, headers = get(f"{REGISTRY}/v2/{REPOSITORY}/manifests/{candidate}", {
        "Accept": ", ".join(MEDIA_TYPES),
        "Authorization": "Bearer " + token,
    })
    digest = "sha256:" + hashlib.sha256(raw).hexdigest()
    if headers.get("Docker-Content-Digest") != digest:
        raise CheckError("manifest digest mismatch")
    content_type = headers.get("Content-Type", "").split(";")[0].strip()
    manifest = json.loads(raw)
    if (content_type not in MEDIA_TYPES or not isinstance(manifest, dict)
            or manifest.get("schemaVersion") != 2
            or manifest.get("mediaType") not in (None, content_type)):
        raise CheckError("invalid image manifest")
    return {"name": digest, "metadata": {"container": {"tags": [candidate]}}}


def blocked(reason, version=None):
    result = {"status": "BLOCKED", "reason": reason}
    if version is not None:
        result["version"] = version
    return result


def check(current=None, health_url=None, get=fetch):
    network_errors = (OSError, ValueError, TypeError, CheckError, urllib.error.URLError, http.client.HTTPException)
    try:
        if health_url is not None:
            current = current_from_health(health_url, get)
        admission.version(current)
    except network_errors:
        return blocked("CURRENT_VERSION_UNVERIFIED")
    try:
        raw, _ = get(RELEASE_URL, {"Accept": "application/vnd.github+json"})
        release = json.loads(raw)
        initial = admission.assess(current, release, [])
    except network_errors:
        return blocked("UPSTREAM_UNAVAILABLE_OR_INVALID")
    # Never fetch registry or attempt changes if the release screen rejected it.
    if initial.get("reason") != "REGISTRY_TAG_MISSING_OR_AMBIGUOUS":
        return initial
    candidate = initial["version"]
    try:
        package = resolve_registry(candidate, get)
        return admission.assess(current, release, [package])
    except network_errors:
        return blocked("REGISTRY_MANIFEST_UNVERIFIED", candidate)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--current")
    source.add_argument("--health-url")
    args = parser.parse_args()
    result = check(args.current, args.health_url)
    print(json.dumps(result, sort_keys=True))
    return 2 if result["status"] == "BLOCKED" else 0


if __name__ == "__main__":
    sys.exit(main())
