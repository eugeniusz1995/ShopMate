"""Shared store lists for ShopMate."""

from asyncio import Lock
from datetime import datetime, timezone
from uuid import uuid4

from homeassistant.components import websocket_api
from homeassistant.helpers.storage import Store
import voluptuous as vol

from .shopping_items import MAX_QUANTITY, shopping_context, shopping_name_keys
from .translations import normalize_name

_KEY = "shopmate_store_lists"
_ACTIONS = ("store_add", "list_add", "list_remove", "default", "item_add", "item_edit", "item_quantity", "move", "remove", "restore", "bought")
_LIMITS = {"store": 64, "item": 64, "name": 200, "product": 200,
           "variant": 200, "priority": 64, "category": 100, "quantity": 100}


def initial_state():
    return {"revision": 0, "default": "", "stores": {
        "tesco": {"name": "Tesco", "items": {}},
        "lidl": {"name": "Lidl", "items": {}},
    }, "purchases": {}}


def text(data, key, required=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > _LIMITS[key]:
        raise ValueError(f"Invalid {key}")
    value = value.strip()
    if required and not value:
        raise ValueError(f"Missing {key}")
    return value


def item_quantity(data, default=None):
    quantity = data.get("quantity", default)
    if type(quantity) is not int or not 1 <= quantity <= MAX_QUANTITY:
        raise ValueError("Quantity must be between 1 and 100")
    return quantity


def apply_action(state, action, data):
    stores = state["stores"]
    if action in ("store_add", "list_add"):
        name = text(data, "name", True)
        custom = action == "list_add"
        if any(store.get("custom", False) == custom and store["name"].casefold() == name.casefold()
               for store in stores.values()):
            raise ValueError("A list with this name already exists")
        store_id = uuid4().hex
        stores[store_id] = {"name": name, "items": {}}
        if custom:
            stores[store_id]["custom"] = True
        return store_id
    store_id = text(data, "store", action != "default")
    if action == "default" and not store_id:
        state["default"] = ""
        return ""
    if store_id not in stores:
        raise ValueError("Store does not exist")
    if action == "default":
        state["default"] = store_id
        return store_id
    if action == "list_remove":
        if not stores[store_id].get("custom", False):
            raise ValueError("Only custom shopping lists can be removed here")
        name = stores.pop(store_id)["name"]
        if state["default"] == store_id:
            state["default"] = ""
        if "removed" in state:
            state["removed"] = {item_id: record for item_id, record in state["removed"].items()
                                if record["store"] != store_id}
        for purchase in state["purchases"].values():
            if purchase["store"] == store_id:
                purchase["store_name"] = name
        return store_id
    items = stores[store_id]["items"]
    if action == "item_add":
        quantity = item_quantity(data, 1)
        name = text(data, "name", True)
        product = text(data, "product")
        variant = text(data, "variant")
        priority = text(data, "priority")
        category = text(data, "category")
        if data.get("merge") is True:
            context = shopping_context(variant, "", priority)
            names = shopping_name_keys(name, data.get("match_names"))
            for item_id, item in items.items():
                previous = item["quantity"]
                if item["bought"] or not 0 < previous <= MAX_QUANTITY - quantity:
                    continue
                if product and item.get("product"):
                    same_product = product == item["product"]
                else:
                    same_product = normalize_name(item["name"]) in names
                if same_product and context == shopping_context(item.get("variant", ""), "", item.get("priority", "")):
                    item["quantity"] += quantity
                    return item_id
        item_id = uuid4().hex
        items[item_id] = {"name": name, "product": product,
                          "variant": variant, "priority": priority,
                          "category": category, "quantity": quantity, "bought": False}
        return item_id
    item_id = text(data, "item", True)
    if action == "restore":
        trash = state.setdefault("removed", {})
        record = trash.get(item_id)
        if not record or record["store"] != store_id:
            raise ValueError("Removed item is no longer available")
        items[item_id] = trash.pop(item_id)["item"]
        return item_id
    if item_id not in items:
        raise ValueError("Item is no longer on this list")
    if action == "remove":
        state.setdefault("removed", {})[item_id] = {"store": store_id, "item": items.pop(item_id)}
    elif action == "item_quantity":
        item = items[item_id]
        delta = data.get("delta")
        if item["bought"] or type(delta) is not int or delta not in (-1, 1):
            raise ValueError("Cannot adjust this item's quantity")
        item["quantity"] = max(1, min(MAX_QUANTITY, item["quantity"] + delta))
    elif action == "item_edit":
        item = items[item_id]
        if item["bought"]:
            raise ValueError("Purchased items cannot be edited")
        name = text(data, "name", True)
        variant = text(data, "variant")
        quantity = item_quantity(data)
        if name.casefold() != item["name"].casefold():
            item.update(product="", category="")
        item.update(name=name, variant=variant, quantity=quantity)
    elif action == "move":
        destination = data.get("destination")
        if not isinstance(destination, str) or destination not in stores or destination == store_id:
            raise ValueError("Choose another store")
        if items[item_id]["bought"]:
            raise ValueError("Purchased items cannot be moved")
        stores[destination]["items"][item_id] = items.pop(item_id)
    elif action == "bought":
        item = items[item_id]
        if not item["bought"]:
            item["bought"] = True
            state["purchases"][item_id] = {**item, "store": store_id,
                                            "date": datetime.now(timezone.utc).isoformat()}
    return item_id


class StoreLists:
    def __init__(self, hass):
        self.storage = Store(hass, 1, "shopmate.store_lists")
        self.lock = Lock()

    async def read(self):
        return (await self.storage.async_load()) or initial_state()

    async def update(self, action, data):
        async with self.lock:
            current = await self.read()
            result = apply_action(current, action, data)
            current["revision"] += 1
            await self.storage.async_save(current)
            return {"id": result, "data": current}


@websocket_api.websocket_command({vol.Required("type"): "shopmate/store_lists/get"})
@websocket_api.async_response
async def ws_get(hass, connection, msg):
    connection.send_result(msg["id"], await hass.data[_KEY].read())


@websocket_api.websocket_command({vol.Required("type"): "shopmate/store_lists/update",
                                  vol.Required("action"): vol.In(_ACTIONS),
                                  vol.Required("data"): dict})
@websocket_api.async_response
async def ws_update(hass, connection, msg):
    try:
        result = await hass.data[_KEY].update(msg["action"], msg["data"])
    except ValueError as error:
        connection.send_error(msg["id"], "invalid_store_list_request", str(error))
    else:
        connection.send_result(msg["id"], result)


def async_register_store_lists(hass):
    if _KEY not in hass.data:
        hass.data[_KEY] = StoreLists(hass)
        websocket_api.async_register_command(hass, ws_get)
        websocket_api.async_register_command(hass, ws_update)
