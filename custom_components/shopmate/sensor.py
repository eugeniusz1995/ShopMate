from collections import Counter, defaultdict

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, Event, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .database import database_path, load_database
from .translations import (
    get_language,
    translate_product,
    translate_category,
    translate_pack,
    translate_unit,
    translate_priority,
    resolve_product,
)



ANY_SHOP_NAMES = {
    "pl": "Dowolny sklep",
    "en": "Any Shop",
    "de": "Beliebiges Geschäft",
    "es": "Cualquier tienda",
}


def choose_preference(counter, records, field):
    if not counter:
        return None, 0

    highest_count = max(counter.values())

    candidates = [
        value
        for value, count in counter.items()
        if count == highest_count
    ]

    if len(candidates) == 1:
        return candidates[0], highest_count

    latest_dates = {}

    for record in records:
        value = str(record.get(field, "")).strip()

        if value in candidates:
            date = str(record.get("date", ""))

            if date > latest_dates.get(value, ""):
                latest_dates[value] = date

    winner = max(
        candidates,
        key=lambda value: latest_dates.get(value, "")
    )

    return winner, highest_count


def build_learning(history, products):
    grouped = defaultdict(lambda: {
        "variants": Counter(),
        "shops": Counter(),
        "records": [],
    })

    product_lookup = {}

    for product in products:
        product_id = product.get("id", "")
        canonical_name = product.get("name", "")

        product_lookup[product_id] = product

        if canonical_name:
            product_lookup[canonical_name.casefold()] = product

    for record in history:
        if record.get("type") != "purchased":
            continue

        product = None
        product_id = record.get("product_id")

        if product_id:
            product = product_lookup.get(product_id)

        if product is None:
            product = resolve_product(
                products,
                record.get("product", "")
            )

        if product is None:
            continue

        key = product.get("id", "")

        grouped[key]["records"].append(record)

        variant = str(record.get("variant", "")).strip()
        shop = str(record.get("shop", "")).strip()

        if variant and variant.casefold() not in [
            "unknown", "unavailable", "none"
        ]:
            grouped[key]["variants"][variant] += 1

        if shop and shop.casefold() not in [
            "unknown", "unavailable", "none", "any shop"
        ]:
            grouped[key]["shops"][shop] += 1

    learning = {}

    for key, data in grouped.items():
        records = data["records"]

        favorite_variant, variant_count = choose_preference(
            data["variants"],
            records,
            "variant"
        )

        favorite_shop, shop_count = choose_preference(
            data["shops"],
            records,
            "shop"
        )

        learning[key] = {
            "product_id": key,
            "records": len(records),
            "favorite_variant": favorite_variant,
            "favorite_variant_count": variant_count,
            "favorite_shop": favorite_shop,
            "favorite_shop_count": shop_count,
            "variants": dict(data["variants"]),
            "shops": dict(data["shops"]),
            "last_purchase": records[-1] if records else None,
        }

    return learning


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
):
    database = await hass.async_add_executor_job(load_database, database_path(hass))
    language = get_language(hass, entry)

    async_add_entities([
        ShopMateProductSensor(database, language)
    ])


class ShopMateProductSensor(SensorEntity):

    _attr_name = "ShopMate Products"
    _attr_unique_id = "shopmate_products"
    _attr_icon = "mdi:cart"
    _attr_should_poll = False

    def __init__(self, database, language):
        self._products = database.get("products", [])
        self._history = database.get("history", [])
        self._shops = database.get("shops", [])
        self._shop_modes = database.get("shop_modes", ["any"])
        self._priorities = database.get("purchase_priorities", [])
        self._categories = database.get("categories", [])
        self._settings = database.get("settings", {})
        self._language = language

        self._learning = build_learning(
            self._history,
            self._products
        )

    async def async_added_to_hass(self):
        await super().async_added_to_hass()

        self.async_on_remove(
            self.hass.bus.async_listen(
                "shopmate_history_updated",
                self._handle_history_updated
            )
        )

    @callback
    def _handle_history_updated(self, event: Event):
        self.async_schedule_update_ha_state(True)

    async def async_update(self):
        database = await self.hass.async_add_executor_job(load_database, database_path(self.hass))

        self._products = database.get("products", [])
        self._history = database.get("history", [])
        self._shops = database.get("shops", [])
        self._shop_modes = database.get("shop_modes", ["any"])
        self._priorities = database.get("purchase_priorities", [])
        self._categories = database.get("categories", [])
        self._settings = database.get("settings", {})

        self._learning = build_learning(
            self._history,
            self._products
        )

    @property
    def native_value(self):
        return len(self._products)

    @property
    def extra_state_attributes(self):

        purchased = [
            record for record in self._history
            if record.get("type") == "purchased"
        ]

        translated_products = []

        for product in self._products:
            product_id = product.get("id", "")

            options = []

            for option in product.get("pack_options", []):
                options.append({
                    **option,
                    "name": translate_pack(
                        product_id,
                        option.get("id", ""),
                        self._language,
                        option.get("name", "")
                    )
                })

            available_shop_ids = product.get(
                "available_shops", []
            )

            available_shop_names = [
                shop.get("name", shop.get("id", ""))
                for shop in self._shops
                if shop.get("id") in available_shop_ids
            ]

            translated_products.append({
                "id": product_id,
                "name": translate_product(
                    product,
                    self._language
                ),
                "original_name": product.get("name", ""),
                "aliases": product.get("aliases", []),
                "category": product.get("category"),
                "category_name": translate_category(
                    product.get("category", ""),
                    self._language
                ),
                "unit": product.get("unit", ""),
                "unit_name": translate_unit(
                    product.get("unit", ""),
                    self._language
                ),
                "shop_mode": product.get("shop_mode", "any"),
                "available_shops": available_shop_ids,
                "available_shop_names": available_shop_names,
                "pack_options": options,
                "options": options,
                "default_pack": product.get("default_pack"),
                "default_quantity": product.get(
                    "default_quantity", 1
                ),
                "priority": product.get(
                    "priority", "next_trip"
                ),
                "priority_name": translate_priority(
                    product.get("priority", "next_trip"),
                    self._language
                ),
            })

        translated_shops = [
            {
                "id": shop.get("id"),
                "name": shop.get("name"),
            }
            for shop in self._shops
        ]

        translated_categories = [
            {
                "id": category.get("id"),
                "name": translate_category(
                    category.get("id", ""),
                    self._language
                ),
                "icon": category.get("icon", "mdi:cart"),
            }
            for category in self._categories
        ]

        translated_priorities = [
            {
                "id": priority,
                "name": translate_priority(
                    priority,
                    self._language
                ),
            }
            for priority in self._priorities
        ]

        translated_shop_modes = []

        for mode in self._shop_modes:
            if mode == "any":
                name = ANY_SHOP_NAMES.get(
                    self._language,
                    "Any Shop"
                )
            else:
                shop = next(
                    (
                        item for item in self._shops
                        if item.get("id") == mode
                    ),
                    None
                )

                name = (
                    shop.get("name", mode)
                    if shop else mode
                )

            translated_shop_modes.append({
                "id": mode,
                "name": name,
            })

        return {
            "language": self._language,
            "shopmate_catalogue": True,

            "products": translated_products,
            "shops": translated_shops,
            "shop_modes": translated_shop_modes,
            "categories": translated_categories,
            "purchase_priorities": translated_priorities,

            "settings": self._settings,

            "history_count": len(self._history),
            "purchase_count": len(purchased),
            "history": self._history,

            "last_entry": (
                self._history[-1]
                if self._history else None
            ),

            "last_purchase": (
                purchased[-1]
                if purchased else None
            ),

            "learning": self._learning,
        }