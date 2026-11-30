from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_state_change_event

from .const import DOMAIN
from .database import database_path, load_database
from .translations import (
    translate_pack,
    normalize_name,
    resolve_product,
)

async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
):
    database = await hass.async_add_executor_job(load_database, database_path(hass))
    products = database.get('products', [])

    language = hass.data.get(DOMAIN, {}).get("language", "en")

    async_add_entities([
        ShopMateVariantSelect(hass, products, language)
    ])


class ShopMateVariantSelect(SelectEntity):

    _attr_name = "ShopMate Wariant"
    _attr_unique_id = "shopmate_variant"
    _attr_icon = "mdi:format-list-bulleted"

    def __init__(self, hass, products, language):
        self.hass = hass
        self.products = products
        self.language = language
        self._current_option = None

        self.async_on_remove(
            async_track_state_change_event(
                hass,
                ["input_select.shopmate_produkt"],
                self._handle_product_change,
            )
        )

    def get_selected_product(self):
        selected = self.hass.states.get(
            "input_select.shopmate_produkt"
        )

        if selected is None:
            return None

        return resolve_product(
            self.products,
            selected.state
        )

    @property
    def options(self):
        product = self.get_selected_product()

        if not product:
            return ["Wybierz produkt"]

        pack_options = product.get("pack_options", [])

        if not pack_options:
            return ["Bochenek"]

        return [
            translate_pack(
                product.get("id", ""),
                option.get("id", ""),
                self.language,
                option.get("name", "")
            )
            for option in pack_options
            if option.get("name")
        ]

    @property
    def current_option(self):
        if self._current_option in self.options:
            return self._current_option

        return self.options[0] if self.options else None

    async def async_select_option(self, option):
        if option not in self.options:
            return

        self._current_option = option
        self.async_write_ha_state()

    async def _handle_product_change(self, event):
        self._current_option = None

        product = self.get_selected_product()

        if not product:
            self.async_write_ha_state()
            return

        product_id = product.get("id", "")

        learning = self.hass.states.get(
            "sensor.shopmate_products"
        )

        if learning is None:
            self.async_write_ha_state()
            return

        learning_data = (
            learning.attributes.get("learning", {})
        )

        suggestion = learning_data.get(product_id, {})

        favorite_variant = suggestion.get(
            "favorite_variant", ""
        )

        favorite_shop = suggestion.get(
            "favorite_shop", ""
        )

        if favorite_variant:
            normalized_favorite = normalize_name(
                favorite_variant
            )

            for pack_option in product.get("pack_options", []):
                option_id = pack_option.get("id", "")
                canonical_name = pack_option.get("name", "")

                possible_names = [canonical_name]

                from .translations import TRANSLATIONS

                for language_data in TRANSLATIONS.values():
                    translated = (
                        language_data
                        .get("packs", {})
                        .get(product_id, {})
                        .get(option_id, "")
                    )

                    if translated:
                        possible_names.append(translated)

                if any(
                    normalize_name(name) == normalized_favorite
                    for name in possible_names
                    if name
                ):
                    self._current_option = translate_pack(
                        product_id,
                        option_id,
                        self.language,
                        canonical_name
                    )
                    break

        if favorite_shop:
            shop_state = self.hass.states.get(
                "input_select.shopmate_shops"
            )

            if (
                shop_state
                and favorite_shop in shop_state.attributes.get(
                    "options", []
                )
            ):
                await self.hass.services.async_call(
                    "input_select",
                    "select_option",
                    {
                        "entity_id": "input_select.shopmate_shops",
                        "option": favorite_shop,
                    },
                )

        self.async_write_ha_state()