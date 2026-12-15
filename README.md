# ShopMate

![ShopMate logo](shopmate-logo.png)

ShopMate by **NeroHa** is a local Home Assistant integration for shared and per-store shopping lists, catalogues, pantry, recipes and a per-account loyalty wallet.

Requires Home Assistant 2026.11.3 or later. See [Releases](https://github.com/eugeniusz1995/ShopMate/releases) for version numbers, changes and downloads.

- [Installation, configuration and browser setup](docs/INSTALL.md)
- [Testing, migration and troubleshooting](docs/TESTING.md)
- [Changes](CHANGELOG.md)
- [Privacy and permissions](docs/PRIVACY.md)

The Shopping List integration is optional. ShopMate creates its own shared to-do entity when the legacy list is absent at setup. A small neutral starter catalogue is created on a new installation. The in-app interface supports Polish and English.

- [HACS tester instructions in Polish](docs/HACS_TESTER_PL.md)

## Publishing a release

Merge and test the changes first. Write short English bullet points under `# Unreleased` in the [changelog](CHANGELOG.md). Describe what users can now do and which issues were fixed. Run `python prepare_release.py VERSION` to update the integration and frontend versions and move those notes under the new version. Commit the version and notes together.

In GitHub **Releases → Draft a new release**, choose that commit, create an identical tag, and use the title `ShopMate by NeroHa VERSION`. Copy the English notes for that version from the changelog into the release description. Mark versions ending in `-beta.N` as pre-releases.

Marketplace surfaces published updates in Home Assistant for installations it manages. Beta users enable the **Pre-release** switch for ShopMate.
