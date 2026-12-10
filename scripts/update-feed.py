#!/usr/bin/env python3
"""Write latest-mac.yml, the update feed electron-updater reads from a GitHub release.

    python3 -I -B scripts/update-feed.py --version 0.101.0 \
        --zip dist/noctua-0.101.0-arm64-mac.zip --out dist/latest-mac.yml

The release workflow builds and signs the app without electron-builder's
publisher, so this script writes the same format electron-builder would: the
zip's file name, size and base64 SHA-512 (electron-updater verifies the
download against it before Squirrel.Mac checks the code signature).

Standard library only: it runs on the signing runner, which installs no
third-party code.
"""

import argparse
import base64
import hashlib
import os
import re
import sys
from datetime import datetime, timezone

VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$")
FILE_NAME_RE = re.compile(r"^[0-9A-Za-z._-]+$")


def sha512_base64(path):
    digest = hashlib.sha512()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return base64.b64encode(digest.digest()).decode("ascii")


def feed(version, zip_path, release_date):
    name = os.path.basename(zip_path)
    if not VERSION_RE.match(version):
        raise ValueError(f"invalid version: {version!r}")
    if not name.endswith(".zip") or not FILE_NAME_RE.match(name):
        raise ValueError(f"unexpected zip file name: {name!r}")
    sha512 = sha512_base64(zip_path)
    size = os.path.getsize(zip_path)
    # Every value is validated above or is base64/ISO text, so none needs
    # escaping; the date is quoted so YAML keeps it a string.
    return (
        f"version: {version}\n"
        "files:\n"
        f"  - url: {name}\n"
        f"    sha512: {sha512}\n"
        f"    size: {size}\n"
        f"path: {name}\n"
        f"sha512: {sha512}\n"
        f"releaseDate: '{release_date}'\n"
    )


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--version", required=True)
    parser.add_argument("--zip", required=True, dest="zip_path")
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    release_date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    try:
        text = feed(args.version, args.zip_path, release_date)
    except (OSError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    with open(args.out, "w", encoding="utf-8") as handle:
        handle.write(text)
    print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
