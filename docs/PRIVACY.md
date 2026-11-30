# Privacy

Store lists, shared list, purchase events, catalogue, pantry and recipes serve the installation. Wallets and appearance profiles are scoped to the authenticated Home Assistant account. Use separate user accounts for separate wallets. This does not replace Home Assistant access controls for shared resources.

ShopMate runs locally by default. The explicitly selected Open Food Facts lookup sends a product barcode to that provider and can download its product image into the local cache. It does not send purchase history, recipes or wallet codes. QR rendering and photo analysis use locally served JS. Remote image URLs on existing products are not fetched automatically.
