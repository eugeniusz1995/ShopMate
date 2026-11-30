# Clean HA acceptance, upgrade and recovery

Use a spare HA or start a separate Home Assistant Container. From the candidate checkout run docker compose -f compose.test.yaml up -d. On the same machine open http://localhost:18123 and create a new synthetic owner. The named volume is dedicated to this test and the integration is read-only mounted. The candidate does not include HACS itself. Install HACS separately in that environment when validating the actual repository distribution. Camera may require HTTPS on another device.

1. Start from an empty config. Install the integration and open the sidebar; check onboarding, Polish/English and the light/dark theme.
2. Search for Rice. Add to the shared list and a store, inspect quantity and variant, mark both bought, and check history.
3. Create a store; edit, move and remove a test item. Verify local catalogue and no external requests by default.
4. Create inventory and a recipe using a test item. Check insufficient stock and add its shortage to a list.
5. Save a synthetic QR card and confirm checkout, an independent test account and shared-versus-private visibility. Verify settings survive reload.
6. Restart Core. Repeat reads. Then upgrade from a prior build containing a synthetic v1/v2 catalogue and wallet; compare records and verify both routing paths with and without the legacy shared list.
7. Check the browser console and Core logs. Record HA version, device, commit and exact result, including skipped steps.

Before an update, back up the integration, shopmate data directory, Home Assistant stores and Lovelace configuration. Upgrade on a clone first. Do not reset the stores. The file migration adds required keys on a version-1 catalogue and preserves existing fields, rows and identifiers. Version 2 is not rewritten on startup. A malformed or future catalogue fails safely and must be repaired from a verified backup. Rollback means restoring compatible code and data together while HA is stopped, then restarting and refreshing the browser.

For missing card JS, verify that the integration finished setup and that the resource URL contains the release version. For a corrupt catalogue, copy it unchanged for analysis before restoring. For duplicate purchases, review old record_purchase automations on a test system. For camera problems use a first-party trusted HTTPS origin and check permissions, or use file/manual entry.
