"""Shared ShopMate recipes and transactional inventory consumption."""

from asyncio import Lock
from base64 import b64decode
from binascii import Error as Base64Error
from datetime import date
from decimal import Decimal
import re
from uuid import uuid4

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .recipe_stock import PRECISION, UNITS, amount, plan
from .store_lists import apply_action as apply_store_action

KEY = "shopmate_recipes"
INVENTORY_KEY = "shopmate_inventory"
STORE_LISTS_KEY = "shopmate_store_lists"
RECIPE_ID = re.compile(r"[a-f0-9]{32}\Z")


def bounded_text(data, key, maximum, required=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > maximum or (required and not value.strip()):
        raise ValueError(f"Invalid {key}")
    return value.strip()


def recipe_fields(data):
    ingredients = data.get("ingredients")
    if not isinstance(ingredients, list) or not 1 <= len(ingredients) <= 100:
        raise ValueError("Enter between 1 and 100 ingredients")
    servings = amount(data.get("servings"))
    duration = amount(data.get("minutes", 0))
    if not 1 <= servings <= 500 or servings != servings.to_integral_value():
        raise ValueError("Invalid serving count")
    if not 0 <= duration <= 10080 or duration != duration.to_integral_value():
        raise ValueError("Invalid preparation time")
    normalized = []
    for item in ingredients:
        if not isinstance(item, dict):
            raise ValueError("Invalid ingredient")
        unit = bounded_text(item, "unit", 8, True)
        quantity = amount(item.get("quantity"))
        if unit not in UNITS or not quantity or quantity != quantity.quantize(PRECISION):
            raise ValueError("Invalid ingredient quantity or unit")
        normalized.append({
            "name": bounded_text(item, "name", 200, True),
            "product": bounded_text(item, "product", 200),
            "quantity": float(quantity),
            "unit": unit,
        })
    favorite = data.get("favorite", False)
    if type(favorite) is not bool:
        raise ValueError("Invalid favorite")
    photo = bounded_text(data, "photo", 100000)
    if photo:
        try:
            image = b64decode(photo, validate=True)
        except (ValueError, Base64Error) as error:
            raise ValueError("Invalid recipe photo") from error
        if len(image) > 72000 or not image.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
            raise ValueError("Recipe photo must be a small JPEG or PNG")
    return {
        "name": bounded_text(data, "name", 200, True),
        "description": bounded_text(data, "description", 10000),
        "category": bounded_text(data, "category", 100),
        "servings": int(servings),
        "minutes": int(duration),
        "ingredients": normalized,
        "favorite": favorite,
        "photo": photo,
    }


class Recipes:
    def __init__(self, hass):
        self.hass = hass
        self.store = Store(hass, 1, "shopmate.recipes", private=True)
        self.lock = Lock()

    async def read(self):
        state = await self.store.async_load()
        return state if state is not None else {"revision": 0, "recipes": {}, "meals": {}}

    async def update(self, action, data):
        async with self.lock:
            state = await self.read()
            cards, meals = state["recipes"], state["meals"]
            key = bounded_text(data, "id", 32)
            if key and not RECIPE_ID.fullmatch(key):
                raise ValueError("Invalid recipe ID")
            if action == "save":
                if key and key not in cards:
                    raise ValueError("Recipe no longer exists")
                if key and data.get("revision") != cards[key]["revision"]:
                    raise ValueError("Recipe changed on another device")
                revision = cards[key]["revision"] + 1 if key else 0
                key = key or uuid4().hex
                cards[key] = {**recipe_fields(data), "revision": revision}
            elif action == "meal_remove":
                if key not in meals:
                    raise ValueError("Meal no longer exists")
                del meals[key]
            elif key not in cards:
                raise ValueError("Recipe no longer exists")
            elif action == "favorite":
                cards[key]["favorite"] = not cards[key]["favorite"]
                cards[key]["revision"] += 1
            elif action == "remove":
                if any(meal["recipe"] == key for meal in meals.values()):
                    raise ValueError("Remove planned meals before deleting this recipe")
                del cards[key]
            elif action == "meal_add":
                try:
                    day = date.fromisoformat(bounded_text(data, "date", 10, True))
                except ValueError as error:
                    raise ValueError("Invalid meal date") from error
                servings = amount(data.get("servings"))
                if not 1 <= servings <= 500 or servings != servings.to_integral_value():
                    raise ValueError("Invalid serving count")
                meals[uuid4().hex] = {"recipe": key, "date": day.isoformat(), "servings": int(servings)}
            state["revision"] += 1
            await self.store.async_save(state)
            return state

    async def stock(self, key, servings, *, operation="", expected_revision=None):
        recipes = await self.read()
        recipe = recipes["recipes"].get(key)
        if not recipe:
            raise ValueError("Recipe no longer exists")
        inventory = self.hass.data[INVENTORY_KEY]
        async with inventory.lock:
            state = await inventory.read()
            if operation and operation in state.get("recipe_consumptions", {}):
                return {"already_applied": True, "revision": state["revision"]}
            result = plan(recipe, servings, state["items"], today=dt_util.now().date())
            if not operation:
                return {"revision": state["revision"], "recipe_revision": recipe["revision"],
                        "ingredients": result["ingredients"]}
            if expected_revision != (state["revision"], recipe["revision"]):
                raise ValueError("Stock or recipe changed. Preview again")
            if any(item["missing"] for item in result["ingredients"]):
                raise ValueError("Stock is insufficient for this meal")
            for item, quantity in result["deductions"].items():
                batch = state["items"][item]
                batch["quantity"] = float(Decimal(str(batch["quantity"])) - quantity)
                batch["revision"] += 1
            state["revision"] += 1
            state.setdefault("recipe_consumptions", {})[operation] = {
                "recipe": key, "date": dt_util.now().isoformat(), "servings": int(amount(servings)),
                "deductions": {item: float(value) for item, value in result["deductions"].items()},
            }
            await inventory.store.async_save(state)
            return {"already_applied": False, "revision": state["revision"]}

    async def queue_missing(self, key, servings, store_id, operation, inventory_revision, recipe_revision):
        """Queue the confirmed shortage at most once on the chosen store list."""
        lists = self.hass.data[STORE_LISTS_KEY]
        async with lists.lock:
            state = await lists.read()
            requests = state.setdefault("recipe_requests", {})
            if operation in requests:
                previous = requests[operation]
                if previous["recipe"] != key or previous["store"] != store_id or previous["servings"] != servings:
                    raise ValueError("Request ID was already used")
                return {"already_applied": True, "items": previous["items"]}
            preview = await self.stock(key, servings)
            if (preview["revision"], preview["recipe_revision"]) != (inventory_revision, recipe_revision):
                raise ValueError("Stock or recipe changed. Preview again")
            items = []
            for entry in preview["ingredients"]:
                if not entry["missing"]:
                    continue
                missing = Decimal(str(entry["missing"]))
                unit = entry["unit"]
                countable = unit in ("pcs", "packs") and missing == missing.to_integral_value() and missing <= 100
                quantity = int(missing) if countable else 1
                variant = "" if countable and unit == "pcs" else (
                    format(missing.normalize(), "f") + " " + unit if not countable else unit
                )
                items.append(apply_store_action(state, "item_add", {
                    "store": store_id, "name": entry["name"], "product": entry["product"],
                    "quantity": quantity, "variant": variant,
                }))
            if not items:
                return {"already_applied": False, "items": []}
            requests[operation] = {"recipe": key, "store": store_id, "servings": servings, "items": items}
            state["revision"] += 1
            await lists.storage.async_save(state)
            return {"already_applied": False, "items": items}


@websocket_api.websocket_command({vol.Required("type"): "shopmate/recipes/get"})
@websocket_api.async_response
async def ws_get(hass, connection, msg):
    connection.send_result(msg["id"], await hass.data[KEY].read())


@websocket_api.websocket_command({
    vol.Required("type"): "shopmate/recipes/update",
    vol.Required("action"): vol.In(("save", "favorite", "remove", "meal_add", "meal_remove")),
    vol.Required("data"): dict,
})
@websocket_api.async_response
async def ws_update(hass, connection, msg):
    try:
        result = await hass.data[KEY].update(msg["action"], msg["data"])
    except ValueError as error:
        connection.send_error(msg["id"], "recipe_invalid", str(error))
    else:
        connection.send_result(msg["id"], result)


@websocket_api.websocket_command({
    vol.Required("type"): "shopmate/recipes/stock",
    vol.Required("recipe_id"): vol.Match(RECIPE_ID),
    vol.Required("servings"): vol.All(int, vol.Range(min=1, max=500)),
    vol.Optional("operation", default=""): vol.Any("", vol.Match(RECIPE_ID)),
    vol.Optional("inventory_revision", default=-1): int,
    vol.Optional("recipe_revision", default=-1): int,
})
@websocket_api.async_response
async def ws_stock(hass, connection, msg):
    try:
        result = await hass.data[KEY].stock(
            msg["recipe_id"], msg["servings"], operation=msg["operation"],
            expected_revision=(msg["inventory_revision"], msg["recipe_revision"]),
        )
    except ValueError as error:
        connection.send_error(msg["id"], "recipe_stock_conflict", str(error))
    else:
        connection.send_result(msg["id"], result)


@websocket_api.websocket_command({
    vol.Required("type"): "shopmate/recipes/queue_missing",
    vol.Required("recipe_id"): vol.Match(RECIPE_ID),
    vol.Required("servings"): vol.All(int, vol.Range(min=1, max=500)),
    vol.Required("store"): vol.All(str, vol.Length(min=1, max=64)),
    vol.Required("operation"): vol.Match(RECIPE_ID),
    vol.Required("inventory_revision"): int,
    vol.Required("recipe_revision"): int,
})
@websocket_api.async_response
async def ws_queue_missing(hass, connection, msg):
    try:
        result = await hass.data[KEY].queue_missing(
            msg["recipe_id"], msg["servings"], msg["store"], msg["operation"],
            msg["inventory_revision"], msg["recipe_revision"],
        )
    except ValueError as error:
        connection.send_error(msg["id"], "recipe_queue_conflict", str(error))
    else:
        connection.send_result(msg["id"], result)


def async_register_recipes(hass):
    if KEY not in hass.data:
        hass.data[KEY] = Recipes(hass)
        for handler in (ws_get, ws_update, ws_stock, ws_queue_missing):
            websocket_api.async_register_command(hass, handler)
