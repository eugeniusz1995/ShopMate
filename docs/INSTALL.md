# Installation and setup

After a maintainer publishes the beta in a verified ShopMate repository, open HACS → Custom repositories, enter that repository's actual URL and choose Integration. Download 0.1.0-beta.1, enabling prereleases if needed. Restart HA and select Settings → Devices & services → Add integration → ShopMate. No private helpers, scripts or dashboards are needed. For unpublished testing only, copy custom_components/shopmate from this candidate into a separate HA instance and follow the restart and integration steps.

Open ShopMate in the sidebar. Select language and theme in onboarding. To embed the card, edit your dashboard and select ShopMate App or use:

```yaml
type: custom:shopmate-app-card
```

The integration registers the JS module automatically. If coming from the private builds, back up Lovelace and remove only a duplicate manually registered ShopMate app-card resource after verifying the new sidebar and card. If the card is initially missing from the picker, refresh the browser after setup. The integration similarly loads recipes and wallet dependencies from the same HA instance.

An existing todo.shopping_list is kept when it is available during integration setup. Otherwise the integration exposes its own shared list. Per-store lists and their history are separate. Use the native ShopMate actions for these lists. The separate sensor and variant select remain available for legacy automations. The variant select can use legacy helpers if present, but the normal application does not need them.
