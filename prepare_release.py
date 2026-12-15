"""Prepare the ShopMate version and its release notes."""

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
INTEGRATION = ROOT / "custom_components" / "shopmate"
VERSION = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}(?:-beta\.[1-9][0-9]*)?")
CONSTANT = re.compile(r'^RELEASE_VERSION = "(?P<version>[^"\r\n]+)"$', re.MULTILINE)
CHANGELOG_SECTION = re.compile(r"^# (?P<title>[^\n]+)$", re.MULTILINE)


def prepare_changelog(changelog, version):
    sections = list(CHANGELOG_SECTION.finditer(changelog))
    by_title = {heading["title"]: index for index, heading in enumerate(sections)}
    for title in (version, "Unreleased"):
        if title not in by_title:
            continue
        index = by_title[title]
        heading = sections[index]
        end = sections[index + 1].start() if index + 1 < len(sections) else len(changelog)
        notes = changelog[heading.end():end]
        if not any(line.startswith("- ") and line[2:].strip() for line in notes.splitlines()):
            raise ValueError(f"Add at least one user-facing release note in English under # {title}.")
        return changelog[:heading.start()] + f"# {version}" + changelog[heading.end():]
    raise ValueError("Add user-facing release notes in English under # Unreleased in CHANGELOG.md.")


def prepare(version):
    changelog_path = ROOT / "CHANGELOG.md"
    original_changelog = changelog_path.read_text(encoding="utf-8")
    changelog = prepare_changelog(original_changelog, version)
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
    if changelog != original_changelog:
        changelog_path.write_text(changelog, encoding="utf-8")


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
