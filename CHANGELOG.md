# 0.1.0-beta.10

- Replace the card editor videos with interactive guides for layout, the shopping list, tabs, and appearance.

# 0.1.0-beta.9

- Add a one-line shopping preview that uses the dashboard card background, with a configurable icon, colour and animation. The icon can also animate periodically on an empty list.
- Use red for the remove button on individual shopping items.

# 0.1.0-beta.8

- Keep the shopping list in place when checking off items near the top of the screen.
- Use smaller product thumbnails and display pack size separately from the item count.
- Choose catalogue photos, online Lidl and Tesco photos, category icons, or no artwork in the card editor.
- Match Coca-Cola cans, bottles, and multipacks to different retailer product pages and photos.
- Show a category icon when a product photo is unavailable. Only a loaded photo opens the preview.
- Show only the ShopMate icon above the full shopping list.
- Highlight the full-list button in the collapsed preview header and show extra tabs only after expanding the card.
- Gently lift the full-list button icon at intervals while the card is collapsed.

# 0.1.0-beta.7

- Keep the collapsed card at a stable height when swiping between product pages.
- Hide the preview arrows in the card editor while keeping swipe and keyboard navigation.
- Wrap long card titles and active list names on narrow dashboard cards.
- Show the selected list name next to the ShopMate icon on a collapsed card. The icon briefly moves when a product is checked off.
- Increase the quantity of an existing item when the same product is added from the catalogue or pantry. Load the current card version in the ShopMate sidebar.
- Make product category colours more vivid in the full list and collapsed preview.

# 0.1.0-beta.6

- Swipe through products or use the page controls on a collapsed shopping card. Pause or resume automatic rotation from the preview options menu.
- Add another quantity of the same product to its existing unchecked row on the main list or a custom list. Different package sizes and assigned stores remain separate.
- Tap an item's quantity to reveal the increase and decrease buttons.
- Show package sizes and store names next to each other in the add form and as compact, labelled details on shopping items.

# 0.1.0-beta.5

- Keep the shopping list in place on phones when items are added or the list refreshes. Keep rotating previews the same height and animate their contents without resizing the full card on phones.
- Compare card layouts in the dashboard editor and try confirmation and preview animations before applying them. Related card settings are grouped together.
- Use the Marketplace icon in the card header, with light and dark variants. Add icons to animation previews and shopping confirmations.
- Show the optional store picker only while adding a product to the main list. The store picker and shopping list picker can be enabled independently in the card editor.
- Add and remove stores for the optional picker in each card. Lidl and Tesco are included by default.
- Open a short silent video from each section of the card editor. The demonstrations are available in Polish and English.

# 0.1.0-beta.4

- Add an optional package-size picker next to the quantity controls. It appears when you type a recognised product name or select a suggestion with known sizes. Choose the volume for milk or cola, the weight for chicken, or the number of eggs per carton.
- Use sizes from the ShopMate catalogue when available. Show and let you edit the saved size on both the main shopping list and custom lists.

# 0.1.0-beta.3

- Show the name ShopMate by NeroHa in Home Assistant and Marketplace.
- Add a new icon and logo for light and dark themes, and display the logo in the repository description.
- Add a release preparation command that keeps the integration and frontend versions in sync.

# 0.1.0-beta.2

- Add a visual card editor with size, views, language, shopping controls and appearance settings.
- Add two collapsible dashboard previews, optional product rotation and check-off, and a shortcut to the full list.
- Group products automatically, offer suggestions and show known product names in Polish or English according to the card setting.
- Add custom shopping lists, quantity controls before and after adding, and shared-list bulk clearing with an itemised confirmation.
- Show shopping progress and allow undoing the last completion while the completion countdown is displayed.

# 0.1.0-beta.1

- Add autonomous setup, starter catalogue and a built-in fallback shared list.
- Load the responsive 14.1 frontend and the deployed wallet3 QR functionality automatically.
- Make catalogue network search opt-in and disable direct remote image loading.
- Preserve existing version-2 catalogue and Home Assistant stores. Support migration of version 1 with an atomic write.
