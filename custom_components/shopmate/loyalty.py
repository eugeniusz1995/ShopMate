"""Private, local loyalty wallet for ShopMate."""

import base64
import binascii
import re
from asyncio import Lock
from uuid import uuid4

from homeassistant.components import websocket_api
from homeassistant.helpers.storage import Store
import voluptuous as vol

from .catalogue_core import normalize_ean

_KEY = "shopmate_loyalty"
_MIME = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")


def field(data, key, limit, required=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"Invalid {key}")
    return value.strip()


def card_fields(data):
    name = field(data, "name", 100, True)
    store = field(data, "store", 100)
    number = field(data, "number", 80)
    code = data.get("code")
    kind = field(data, "format", 12, True)
    if not isinstance(code, str) or not code or len(code) > 512:
        raise ValueError("Invalid code")
    retail = {"ean13": 13, "ean8": 8, "upca": 12}
    if kind == "ean" or kind in retail:
        if kind in retail and (not code.isascii() or not code.isdecimal() or len(code) != retail[kind]):
            raise ValueError("Incorrect retail code length")
        normalize_ean(code)
    elif kind == "upce":
        if not re.fullmatch(r"[01][0-9]{7}", code):
            raise ValueError("UPC-E needs number system, six digits and check digit")
        system, body, check = code[0], code[1:7], code[-1]
        a, b, c, d, e, f = body
        if f in "012":
            expanded = system + a + b + f + "0000" + c + d + e
        elif f == "3":
            expanded = system + a + b + c + "00000" + d + e
        elif f == "4":
            expanded = system + a + b + c + d + "00000" + e
        else:
            expanded = system + a + b + c + d + e + "0000" + f
        normalize_ean(expanded + check)
    elif kind == "code128":
        if not re.fullmatch(r"[ -~]{1,64}", code):
            raise ValueError("Code 128 accepts up to 64 printable ASCII characters")
    elif kind == "code39":
        if not re.fullmatch(r"[0-9A-Z .$/+%\-]{1,64}", code):
            raise ValueError("Invalid Code 39 data")
    elif kind not in {"qrcode", "pdf417", "datamatrix"}:
        raise ValueError("Unsupported barcode format")
    owner = field(data, "owner", 100)
    description = field(data, "description", 500)
    logo = field(data, "logo", 100000)
    if logo:
        try:
            image = base64.b64decode(logo, validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError("Invalid logo") from error
        if not image.startswith(_MIME) or len(image) > 72000:
            raise ValueError("Logo must be a small JPEG or PNG")
    favorite = data.get("favorite", False)
    if not isinstance(favorite, bool):
        raise ValueError("Invalid favorite")
    return {"name": name, "store": store, "number": number, "code": code, "format": kind,
            "logo": logo, "favorite": favorite, "owner": owner, "description": description}


class Wallet:
    def __init__(self, hass):
        self.hass = hass
        self.lock = Lock()
        self.stores = {}

    def for_user(self, user_id):
        if user_id not in self.stores:
            self.stores[user_id] = Store(self.hass, 1, f"shopmate.loyalty.{user_id}", private=True)
        return self.stores[user_id]

    async def read(self, user_id):
        return (await self.for_user(user_id).async_load()) or {"cards": {}, "removed": {}}

    async def change(self, user_id, action, data):
        async with self.lock:
            state = await self.read(user_id)
            cards = state["cards"]
            key = field(data, "id", 64)
            if action == "save":
                if key and key not in cards:
                    raise ValueError("Card not found")
                if not key and len(cards) >= 100:
                    raise ValueError("Wallet limit reached")
                cards[key or uuid4().hex] = card_fields(data)
            elif action == "restore":
                if key not in state["removed"]:
                    raise ValueError("Card not found")
                cards[key] = state["removed"].pop(key)
            elif key not in cards:
                raise ValueError("Card not found")
            elif action == "remove":
                state["removed"][key] = cards.pop(key)
                while len(state["removed"]) > 10:
                    state["removed"].pop(next(iter(state["removed"])))
            elif action == "favorite":
                cards[key]["favorite"] = not cards[key]["favorite"]
            await self.for_user(user_id).async_save(state)
            return cards


@websocket_api.websocket_command({vol.Required("type"): "shopmate/loyalty/get"})
@websocket_api.async_response
async def ws_get(hass, connection, msg):
    state = await hass.data[_KEY].read(connection.user.id)
    connection.send_result(msg["id"], state["cards"])


@websocket_api.websocket_command({vol.Required("type"): "shopmate/loyalty/change",
                                  vol.Required("action"): vol.In(("save", "remove", "restore", "favorite")),
                                  vol.Required("data"): dict})
@websocket_api.async_response
async def ws_change(hass, connection, msg):
    try:
        cards = await hass.data[_KEY].change(connection.user.id, msg["action"], msg["data"])
    except ValueError as error:
        connection.send_error(msg["id"], "loyalty_invalid", str(error))
    else:
        connection.send_result(msg["id"], cards)


def async_register_loyalty(hass):
    if _KEY not in hass.data:
        hass.data[_KEY] = Wallet(hass)
        websocket_api.async_register_command(hass, ws_get)
        websocket_api.async_register_command(hass, ws_change)

