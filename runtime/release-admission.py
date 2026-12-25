#!/usr/bin/env python3
"""Read-only admission gate. A pass permits isolated testing, never deployment."""
import json
import pathlib
import re
import sys

VERSION = re.compile(r"[0-9]+(?:\.[0-9]+){2,3}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
# Conservative stop conditions; release notes are not a security attestation.
RISK = re.compile(r"known issues?|data[- ]loss|delete[s]? (?:your|user) (?:own )?files|purge.{0,60}(?:more than|ignore|unsafe)|exclusions? have no effect|security (?:issue|vulnerability)|do not (?:upgrade|update)", re.I)

def version(value):
    if not isinstance(value, str) or len(value) > 40 or not VERSION.fullmatch(value):
        raise ValueError("invalid version")
    parts = tuple(map(int, value.split(".")))
    return parts + (0,) * (4 - len(parts))

def assess(current, release, packages):
    def result(status, reason, **extra):
        return {"status":status, "reason":reason, **extra}
    installed = version(current)
    if not isinstance(release, dict) or release.get("draft") is not False or release.get("prerelease") is not False:
        return result("BLOCKED","NOT_PUBLISHED_STABLE")
    tag = release.get("tag_name")
    if not isinstance(tag,str) or not tag.startswith("v"):
        return result("BLOCKED","INVALID_RELEASE_TAG")
    candidate = tag[1:]
    try:
        target = version(candidate)
    except ValueError:
        return result("BLOCKED","INVALID_RELEASE_TAG")
    if target <= installed:
        return result("NO_UPDATE","NOT_NEWER",version=candidate)
    notes = release.get("body")
    if not isinstance(notes,str) or not notes.strip():
        return result("BLOCKED","MISSING_RELEASE_NOTES",version=candidate)
    if RISK.search(notes):
        return result("BLOCKED","UPSTREAM_RISK_REVIEW_REQUIRED",version=candidate)
    if not isinstance(packages,list):
        return result("BLOCKED","INVALID_REGISTRY_METADATA",version=candidate)
    matching = []
    for package in packages:
        if not isinstance(package,dict):
            return result("BLOCKED","INVALID_REGISTRY_METADATA",version=candidate)
        meta = package.get("metadata",{})
        if not isinstance(meta,dict) or not isinstance(meta.get("container",{}),dict):
            return result("BLOCKED","INVALID_REGISTRY_METADATA",version=candidate)
        tags = meta.get("container",{}).get("tags",[])
        if not isinstance(tags,list) or any(not isinstance(t,str) for t in tags):
            return result("BLOCKED","INVALID_REGISTRY_METADATA",version=candidate)
        if candidate in tags:
            matching.append(package.get("name"))
    if len(matching) != 1 or not isinstance(matching[0],str) or not DIGEST.fullmatch(matching[0]):
        return result("BLOCKED","REGISTRY_TAG_MISSING_OR_AMBIGUOUS",version=candidate)
    return result("ELIGIBLE_FOR_CLONE","CLONE_AND_BACKUP_GATES_REQUIRED",version=candidate,digest=matching[0])

def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: release-admission.py CURRENT RELEASE_JSON REGISTRY_VERSIONS_JSON")
    try:
        release = json.loads(pathlib.Path(sys.argv[2]).read_text())
        packages = json.loads(pathlib.Path(sys.argv[3]).read_text())
        result = assess(sys.argv[1],release,packages)
    except (OSError,ValueError,TypeError):
        result = {"status":"BLOCKED","reason":"INVALID_INPUT"}
    print(json.dumps(result,sort_keys=True))
    return 2 if result["status"] == "BLOCKED" else 0

if __name__ == "__main__":
    sys.exit(main())
