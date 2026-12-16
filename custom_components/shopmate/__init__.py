import asyncio
import logging
from datetime import datetime, timezone
from uuid import uuid4
from pathlib import Path

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.todo import TodoItem
from homeassistant.components.todo.const import (
    DATA_COMPONENT,
    TodoItemStatus,
)

from .const import DOMAIN, PLATFORMS, RELEASE_VERSION
from .database import append_record, database_path, initialize_storage, load_database
from .shopping_items import MAX_QUANTITY, shopping_context, shopping_name_keys, shopping_summary
from .translations import (
    TRANSLATIONS,
    get_language,
    normalize_name,
    resolve_product,
    translate_product,
    translate_pack,
    translate_priority,
)

_LOGGER = logging.getLogger(__name__)

PANEL_URL = "/shopmate_panel"
PANEL_PATH = "shopmate"
PANEL_NAME = "shopmate-beta-panel"
CARD_URL = f"{PANEL_URL}/shopmate-app-card.js?v={RELEASE_VERSION}"
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


def get_product_options(product):
    """Return product options."""
    if not product:
        return []

    return product.get("options", product.get("pack_options", []))


def resolve_pack(product, variant, language=None):
    """Resolve a product option name in any supported language."""
    if not product or not variant:
        return variant

    normalized = normalize_name(variant)
    product_id = product.get("id", "")

    for option in get_product_options(product):
        option_id = option.get("id", "")
        canonical_name = option.get("name", "")

        possible_names = [canonical_name]

        for language_data in TRANSLATIONS.values():
            translated_name = (
                language_data
                .get("packs", {})
                .get(product_id, {})
                .get(option_id, "")
            )

            if translated_name:
                possible_names.append(translated_name)

        for possible_name in possible_names:
            if (
                possible_name
                and normalize_name(possible_name) == normalized
            ):
                return canonical_name

    return variant


def make_record(database, data, record_type):
    """Normalize one shopping or purchase record."""

    product = resolve_product(
        database.get("products", []),
        data["product_name"],
    )

    product_name = (
        product.get("name")
        if product
        else data["product_name"]
    )

    variant = data.get("variant", "")

    if product and variant:
        variant = resolve_pack(product, variant)

    return {
        "id": f"{record_type}_{uuid4().hex}",
        "date": datetime.now(timezone.utc).isoformat(),
        "type": record_type,
        "product": product_name,
        "product_id": product.get("id") if product else None,
        "variant": variant,
        "quantity": data.get("quantity", 1),
        "shop": data.get("shop", ""),
        "priority": data.get("priority", ""),
    }

async def async_register_panel(hass: HomeAssistant):
    """Register the ShopMate sidebar panel."""

    domain_data = hass.data.setdefault(DOMAIN, {})

    if not domain_data.get("static_path_registered"):
        frontend_path = Path(__file__).parent / "frontend"
        javascript_file = frontend_path / "shopmate-beta-panel.js"

        if not javascript_file.is_file():
            raise FileNotFoundError(
                f"ShopMate frontend file not found: {javascript_file}"
            )

        await hass.http.async_register_static_paths([
            StaticPathConfig(
                "/shopmate_brand",
                str(frontend_path.parent / "brand"),
                cache_headers=False,
            ),
            StaticPathConfig(
                PANEL_URL,
                str(frontend_path),
                cache_headers=False,
            )
        ])

        domain_data["static_path_registered"] = True

    if domain_data.get("panel_registered"):
        return

    await panel_custom.async_register_panel(
        hass,
        webcomponent_name=PANEL_NAME,
        frontend_url_path="shopmate",
        sidebar_title="ShopMate",
        sidebar_icon="mdi:cart-outline",
        module_url=f"{PANEL_URL}/shopmate-beta-panel.js?v={RELEASE_VERSION}",
        embed_iframe=False,
        require_admin=False,
    )

    frontend.add_extra_js_url(hass, CARD_URL)
    domain_data["panel_registered"] = True

    _LOGGER.info("ShopMate panel registered successfully")


async def async_setup(hass: HomeAssistant, config: dict):
    """Set up ShopMate services."""
    from .catalogue import async_register_catalogue
    from .store_lists import async_register_store_lists
    from .inventory import async_register_inventory
    from .loyalty import async_register_loyalty
    from .recipes import async_register_recipes

    async_register_catalogue(hass)
    async_register_store_lists(hass)
    async_register_inventory(hass)
    async_register_loyalty(hass)
    async_register_recipes(hass)
    shopping_add_lock = asyncio.Lock()

    def save_record(data, kind):
        return append_record(database_path(hass), lambda database: make_record(database, data, kind))

    def fire_history_event(record):
        hass.bus.async_fire(
            "shopmate_history_updated",
            {"record": record},
        )

    def current_language():
        return hass.data.get(DOMAIN, {}).get("language", "en")

    async def handle_record_added(call: ServiceCall):
        record = await hass.async_add_executor_job(
            save_record,
            dict(call.data),
            "added",
        )
        fire_history_event(record)

    async def handle_record_purchase(call: ServiceCall):
        record = await hass.async_add_executor_job(
            save_record,
            dict(call.data),
            "purchased",
        )
        fire_history_event(record)

    async def handle_change_quantity(call: ServiceCall):
        async with shopping_add_lock:
            todo_id = hass.data.get(DOMAIN, {}).get("todo_entity_id")
            component = hass.data.get(DATA_COMPONENT)
            todo = component.get_entity(todo_id) if component is not None and todo_id else None
            item = next(
                (row for row in todo.todo_items or [] if row.uid == call.data["item"]),
                None,
            ) if todo is not None else None
            if item is None or not item.summary or item.status == TodoItemStatus.COMPLETED:
                raise HomeAssistantError("The shopping item is no longer available")
            name, quantity, variant, shop, priority = shopping_summary(item.summary)
            total = max(1, min(MAX_QUANTITY, quantity + call.data["delta"]))
            if total == quantity:
                return
            summary = f"{name} - {total} x {variant} - {shop} - {priority}" if variant else f"{name} × {total}"
            await hass.services.async_call(
                "todo", "update_item",
                {"entity_id": todo_id, "item": item.uid, "rename": summary},
                blocking=True,
            )

    async def handle_add_to_list(call: ServiceCall):
        data = dict(call.data)

        database = await hass.async_add_executor_job(load_database, database_path(hass))
        language = current_language()

        product = resolve_product(
            database.get("products", []),
            data["product_name"],
        )

        product_name = (
            translate_product(product, language)
            if product
            else data["product_name"]
        )

        quantity = data.get("quantity", 1)
        variant = data.get("variant", "")
        unit = data.get("unit", "szt.")
        shop = data.get("shop", "")
        priority = data.get("priority", "")

        canonical_variant = resolve_pack(product, variant)

        if product and canonical_variant:
            for option in get_product_options(product):
                if option.get("name") == canonical_variant:
                    variant = translate_pack(
                        product.get("id", ""),
                        option.get("id", ""),
                        language,
                        canonical_variant,
                    )
                    break

        priority_display = translate_priority(priority, language)
        product_size = variant if variant else unit

        todo_id = hass.data.get(DOMAIN, {}).get("todo_entity_id")
        if not todo_id:
            raise HomeAssistantError("ShopMate shared list is not ready")

        async with shopping_add_lock:
            component = hass.data.get(DATA_COMPONENT)
            todo = component.get_entity(todo_id) if component is not None else None
            target = None
            total = quantity
            if data.get("merge") and todo is not None:
                products = database.get("products", [])
                names = shopping_name_keys(product_name, data.get("match_names"))
                context = shopping_context(canonical_variant or product_size, shop, priority_display)
                for item in todo.todo_items or []:
                    if not item.uid or not item.summary or item.status == TodoItemStatus.COMPLETED:
                        continue
                    name, previous, size, item_shop, item_priority = shopping_summary(item.summary)
                    if not 0 < previous <= MAX_QUANTITY - quantity:
                        continue
                    if normalize_name(name) not in names and (
                        not product or resolve_product(products, name) != product
                    ):
                        continue
                    existing_variant = resolve_pack(product, size)
                    if shopping_context(existing_variant, item_shop, item_priority) == context:
                        target = item.uid
                        total += previous
                        break
            list_item = f"{product_name} - {total} x {product_size} - {shop} - {priority_display}"
            params = {"entity_id": todo_id, "item": list_item}
            if target:
                params.update(item=target, rename=list_item)
            await hass.services.async_call(
                "todo", "update_item" if target else "add_item", params, blocking=True
            )

        record_data = {
            "product_name": product_name,
            "variant": canonical_variant,
            "quantity": quantity,
            "shop": shop,
            "priority": priority,
        }

        record = await hass.async_add_executor_job(
            save_record,
            record_data,
            "added",
        )

        fire_history_event(record)

    record_schema = vol.Schema({
        vol.Required("product_name"): str,
        vol.Optional("variant", default=""): str,
        vol.Optional("quantity", default=1): vol.Coerce(int),
        vol.Optional("shop", default=""): str,
        vol.Optional("priority", default=""): str,
    })

    add_to_list_schema = vol.Schema({
        vol.Required("product_name"): str,
        vol.Optional("variant", default=""): str,
        vol.Optional("quantity", default=1): vol.All(
            vol.Coerce(int),
            vol.Range(min=1, max=MAX_QUANTITY),
        ),
        vol.Optional("unit", default="szt."): str,
        vol.Optional("shop", default=""): str,
        vol.Optional("priority", default=""): str,
        vol.Optional("merge", default=False): bool,
        vol.Optional("match_names", default=list): vol.All([str], vol.Length(max=25)),
    })

    hass.services.async_register(
        DOMAIN,
        "record_added",
        handle_record_added,
        schema=record_schema,
    )

    hass.services.async_register(
        DOMAIN,
        "record_purchase",
        handle_record_purchase,
        schema=record_schema,
    )

    hass.services.async_register(
        DOMAIN,
        "add_to_list",
        handle_add_to_list,
        schema=add_to_list_schema,
    )
    hass.services.async_register(
        DOMAIN,
        "change_quantity",
        handle_change_quantity,
        schema=vol.Schema({
            vol.Required("item"): str,
            vol.Required("delta"): vol.In((-1, 1)),
        }),
    )

    return True


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
) -> bool:
    """Set up ShopMate config entry."""

    language = get_language(hass, entry)

    hass.data.setdefault(DOMAIN, {})
    hass.data[DOMAIN]["language"] = language

    try:
        await hass.async_add_executor_job(
            initialize_storage, database_path(hass), Path(hass.config.path("shopmate", "catalogue"))
        )
    except (OSError, ValueError) as error:
        raise ConfigEntryNotReady(str(error)) from error

    domain_data = hass.data[DOMAIN]
    component = hass.data.get(DATA_COMPONENT)
    legacy_todo = component.get_entity("todo.shopping_list") if component is not None else None
    domain_data["legacy_todo"] = legacy_todo is not None
    domain_data["todo_entity_id"] = legacy_todo.entity_id if legacy_todo is not None else None

    def track_todo(todo_entity):
        """Watch a single shared list without re-importing historical items."""
        processed_item_ids = set()
        processing_lock = asyncio.Lock()

        for item in todo_entity.todo_items or []:
            if (
                item.uid
                and item.status == TodoItemStatus.COMPLETED
            ):
                processed_item_ids.add(str(item.uid))

        async def save_completed_purchase(item_id, summary):
            """Save one completed shopping item."""

            async with processing_lock:
                parts = summary.split(" - ", 3)
                record_data = {"product_name": summary, "quantity": 1}
                if len(parts) >= 2 and " x " in parts[1]:
                    quantity_text, variant = parts[1].split(" x ", 1)
                    if quantity_text.isdecimal() and 0 < int(quantity_text) <= 100:
                        shop, priority = (parts[2:] + ["", ""])[:2]
                        record_data = {
                            "product_name": parts[0], "quantity": int(quantity_text),
                            "variant": variant.strip(), "shop": shop.strip(), "priority": priority.strip(),
                        }

                try:
                    record = await hass.async_add_executor_job(
                        append_record,
                        database_path(hass),
                        lambda database: make_record(database, record_data, "purchased"),
                    )

                    hass.bus.async_fire(
                        "shopmate_history_updated",
                        {"record": record},
                    )

                    _LOGGER.info(
                        "ShopMate recorded purchase",
                    )

                except Exception:
                    processed_item_ids.discard(item_id)

                    _LOGGER.exception(
                        "ShopMate could not save purchase",
                    )

        @callback
        def handle_todo_update(items: list[TodoItem] | None):
            """Detect newly completed shopping items."""

            if items is None:
                return

            current_completed = {}

            for item in items:
                if (
                    item.uid
                    and item.status == TodoItemStatus.COMPLETED
                ):
                    current_completed[str(item.uid)] = item

            current_ids = set(current_completed)

            processed_item_ids.intersection_update(current_ids)

            new_ids = current_ids - processed_item_ids

            for item_id in new_ids:
                processed_item_ids.add(item_id)

                item = current_completed[item_id]

                if not item.summary:
                    continue

                hass.async_create_task(
                    save_completed_purchase(
                        item_id,
                        item.summary,
                    )
                )
        return todo_entity.async_subscribe_updates(handle_todo_update)

    domain_data["track_todo"] = track_todo
    if legacy_todo is not None:
        entry.async_on_unload(track_todo(legacy_todo))

    await hass.config_entries.async_forward_entry_setups(
        entry,
        PLATFORMS,
    )

    await async_register_panel(hass)

    entry.async_on_unload(
        entry.add_update_listener(async_reload_entry)
    )

    return True


async def async_reload_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
) -> None:
    """Reload ShopMate when options change."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
) -> bool:
    """Unload ShopMate."""

    unload_ok = await hass.config_entries.async_unload_platforms(
        entry,
        PLATFORMS,
    )
    if unload_ok:
        frontend.async_remove_panel(
            hass,
            "shopmate",
            warn_if_unknown=False,
        )

        frontend.remove_extra_js_url(hass, CARD_URL)
        hass.data.get(DOMAIN, {})["panel_registered"] = False
        hass.data.get(DOMAIN, {}).pop("language", None)

    return unload_ok
