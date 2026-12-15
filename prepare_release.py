"""Keep the ShopMate integration and frontend versions in sync."""

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
INTEGRATION = ROOT / "custom_components" / "shopmate"
VERSION = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}(?:-beta\.[1-9][0-9]*)?")
CONSTANT = re.compile(r'^RELEASE_VERSION = "(?P<version>[^"\r\n]+)"$', re.MULTILINE)


def prepare(version):
    manifest_path = INTEGRATION / "manifest.json"
    constants_path = INTEGRATION / "const.py"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    constants = constants_path.read_text(encoding="utf-8")
    matches = list(CONSTANT.finditer(constants))
    if len(matches) != 1:
        raise ValueError("Expected one RELEASE_VERSION in const.py")

    manifest["version"] = version
    constants = CONSTANT.sub(f'RELEASE_VERSION = "{version}"', constants)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    constants_path.write_text(constants, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", help="MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-beta.N")
    args = parser.parse_args()
    if not VERSION.fullmatch(args.version):
        parser.error("Use a version such as 0.1.0-beta.3 or 0.1.0.")
    try:
        prepare(args.version)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Prepared ShopMate {args.version}")


if __name__ == "__main__":
    main()
