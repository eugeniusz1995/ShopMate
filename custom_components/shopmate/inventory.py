"""Shared household inventory for ShopMate."""

from asyncio import Lock
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from unicodedata import normalize
from uuid import uuid4

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.helpers.storage import Store

_KEY = "shopmate_inventory"
_UNITS = ("pcs", "ml", "l", "g", "kg", "packs")
_ACTIONS = ("location_add", "add", "adjust", "edit", "remove", "restore")


def initial_state():
    return {"revision": 0, "locations": {key: {"name": ""} for key in ("fridge", "freezer", "pantry")},
            "items": {}, "removed": {}}


def text(data, key, limit=200, required=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"Invalid {key}")
    return value.strip()


def amount(data, key, minimum=Decimal(0)):
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float, str)) or len(str(value)) > 30:
        raise ValueError(f"Invalid {key}")
    try:
        result = Decimal(str(value))
        if not result.is_finite() or result < minimum or result > 1000000 or result != result.quantize(Decimal("0.001")):
            raise ValueError(f"Invalid {key}")
    except InvalidOperation as error:
        raise ValueError(f"Invalid {key}") from error
    return result


def fields(state, data):
    location = text(data, "location", 64, True)
    if location not in state["locations"]:
        raise ValueError("Unknown location")
    unit = text(data, "unit", 8, True)
    if unit not in _UNITS:
        raise ValueError("Unknown unit")
    expiry = text(data, "expiry", 10)
    if expiry:
        expiry = date.fromisoformat(expiry).isoformat()
    minimum = None if data.get("minimum") in (None, "") else float(amount(data, "minimum"))
    return {"location": location, "unit": unit, "expiry": expiry, "minimum": minimum,
            "quantity": float(amount(data, "quantity"))}


def apply_action(state, action, data):
    items = state["items"]
    if action == "location_add":
        name = text(data, "name", 80, True)
        standard = {"fridge", "freezer", "pantry", "lodówka", "zamrażarka", "spiżarnia"}
        if name.casefold() in standard or any(location["name"].casefold() == name.casefold() for location in state["locations"].values()):
            raise ValueError("Location already exists")
        location = uuid4().hex
        state["locations"][location] = {"name": name}
        return location
    if action == "add":
        name = text(data, "name", required=True)
        product = text(data, "product")
        if not product:
            digest = sha256(normalize("NFKC", name).casefold().encode()).hexdigest()[:24]
            product = "manual:" + digest
        now = datetime.now(timezone.utc).isoformat()
        item = uuid4().hex
        items[item] = {**fields(state, data), "name": name, "product": product,
                       "image": text(data, "image", 1000), "added": now, "revision": 0}
        return item
    item = text(data, "item", 64, True)
    if action == "restore":
        if item not in state["removed"] or item in items:
            raise ValueError("Removed item is unavailable")
        items[item] = state["removed"].pop(item)
        return item
    if item not in items:
        raise ValueError("The stock entry no longer exists")
    current = items[item]
    if action == "adjust":
        quantity = Decimal(str(current["quantity"])) + amount(data, "delta", Decimal(-1000000))
        if not 0 <= quantity <= 1000000:
            raise ValueError("Adjustment would create an invalid quantity")
        current["quantity"] = float(quantity)
    else:
        if data.get("revision") != current["revision"]:
            raise ValueError("This stock entry changed on another device")
        if action == "remove":
            state["removed"][item] = items.pop(item)
        else:
            current.update(fields(state, data))
    current["revision"] += 1
    return item


class Inventory:
    def __init__(self, hass):
        self.store = Store(hass, 1, "shopmate.inventory")
        self.lock = Lock()

    async def read(self):
        return (await self.store.async_load()) or initial_state()

    async def update(self, action, data):
        async with self.lock:
            state = await self.read()
            result = apply_action(state, action, data)
            state["revision"] += 1
            await self.store.async_save(state)
            return result, state


def public_state(state):
    return {key: state[key] for key in ("revision", "items", "locations")}


@websocket_api.websocket_command({vol.Required("type"): "shopmate/inventory/get"})
@websocket_api.async_response
async def ws_get(hass, connection, msg):
    connection.send_result(msg["id"], public_state(await hass.data[_KEY].read()))


@websocket_api.websocket_command({vol.Required("type"): "shopmate/inventory/update",
                                  vol.Required("action"): vol.In(_ACTIONS), vol.Required("data"): dict})
@websocket_api.async_response
async def ws_update(hass, connection, msg):
    try:
        item, state = await hass.data[_KEY].update(msg["action"], msg["data"])
    except ValueError as error:
        connection.send_error(msg["id"], "inventory_invalid", str(error))
    else:
        connection.send_result(msg["id"], {"id": item, "data": public_state(state)})


def async_register_inventory(hass):
    if _KEY not in hass.data:
        hass.data[_KEY] = Inventory(hass)
        websocket_api.async_register_command(hass, ws_get)
        websocket_api.async_register_command(hass, ws_update)
