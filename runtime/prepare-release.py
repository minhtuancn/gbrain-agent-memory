#!/usr/bin/env python3
"""Validate official stable release and extract only its verified binary."""
import hashlib
import json
import pathlib
import re
import shutil
import sys
import tarfile

ARCHIVE = "gbrain-linux-x64.tar.xz"

def stable_version(release):
    tag = release.get("tag_name", "")
    if release.get("draft") is not False or release.get("prerelease") is not False:
        raise ValueError("release must be published stable")
    if not re.fullmatch(r"v[0-9]+(?:\.[0-9]+){2,3}", tag):
        raise ValueError("invalid version")
    assets = [a.get("name") for a in release.get("assets", [])]
    if assets.count(ARCHIVE) != 1 or assets.count("SHA256SUMS") != 1:
        raise ValueError("required release assets missing or ambiguous")
    return tag[1:]

def prepare(directory, output):
    directory, output = pathlib.Path(directory), pathlib.Path(output)
    archive = directory / ARCHIVE
    matches = []
    for line in (directory / "SHA256SUMS").read_text().splitlines():
        m = re.fullmatch(r"([0-9a-fA-F]{64})\s+\*?" + re.escape(ARCHIVE), line)
        if m:
            matches.append(m.group(1).lower())
    if len(matches) != 1:
        raise ValueError("missing or ambiguous archive checksum")
    with archive.open("rb") as f:
        actual = hashlib.file_digest(f, "sha256").hexdigest()
    if actual != matches[0]:
        raise ValueError("archive checksum mismatch")
    with tarfile.open(archive, "r:xz") as tar:
        members = tar.getmembers()
        if len(members) != 1 or members[0].name != "gbrain" or not members[0].isfile():
            raise ValueError("unexpected archive member")
        member = members[0]
        if not 0 < member.size <= 900 * 1024 * 1024:
            raise ValueError("invalid binary size")
        output.mkdir(exist_ok=False)
        with tar.extractfile(member) as src, (output / "gbrain").open("xb") as dst:
            shutil.copyfileobj(src, dst)
    (output / "gbrain").chmod(0o755)
    return actual

if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "version":
        print(stable_version(json.loads(pathlib.Path(sys.argv[2]).read_text())))
    elif len(sys.argv) == 4 and sys.argv[1] == "prepare":
        print(prepare(sys.argv[2], sys.argv[3]))
    else:
        raise SystemExit("usage: prepare-release.py version RELEASE_JSON | prepare ASSET_DIR NEW_OUTPUT_DIR")
