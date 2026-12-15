# Installation and setup

Open HACS → Custom repositories, add `https://github.com/eugeniusz1995/ShopMate` as an Integration, then download ShopMate. Select a prerelease if needed. Restart Home Assistant and select Settings → Devices & services → Add integration → ShopMate. The integration works with a standard Home Assistant setup.

For an existing HACS installation, use the ShopMate update in **Settings → System → Updates** or open ShopMate in HACS. Select the new release and restart Home Assistant after downloading. Leave prereleases enabled if you track the beta channel.

Open ShopMate in the sidebar. Select language and theme in onboarding. To embed the card, edit your dashboard and select ShopMate App or use:

```yaml
type: custom:shopmate-app-card
```

The integration registers the JS module automatically. If coming from the private builds, back up Lovelace and remove only a duplicate manually registered ShopMate app-card resource after verifying the new sidebar and card. If the card is initially missing from the picker, refresh the browser after setup. The integration similarly loads recipes and wallet dependencies from the same HA instance.

An existing todo.shopping_list is kept when it is available during integration setup. Otherwise the integration exposes its own shared list. Per-store lists and their history are separate. Use the native ShopMate actions for these lists. The separate sensor and variant select remain available for legacy automations. The variant select can use legacy helpers if present, but the normal application does not need them.
