"""Authenticated local-first ShopMate catalogue."""

import base64
import json
import logging
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import RLock
from time import monotonic
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from homeassistant.components import websocket_api
import voluptuous as vol

from .catalogue_core import OFF_FIELDS, clean_text, normalize_ean, package_from_off

_LOGGER = logging.getLogger(__name__)
_KEY = "shopmate_catalogue"
MAX_IMAGE = 2 * 1024 * 1024
IMAGE_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


class Catalogue:
    def __init__(self, directory):
        self.directory = directory
        self.path = directory / "packages.json"
        self.lock = RLock()
        self.opener = None
        self.last_lookup = float("-inf")

    def _read(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        if data.get("version") != 1 or not isinstance(data.get("packages"), dict):
            raise ValueError("Unsupported catalogue storage format")
        return data["packages"]

    def _write(self, packages):
        document = json.dumps({"version": 1, "packages": packages}, ensure_ascii=False)
        atomic_write(self.path, document.encode("utf-8"))

    def all(self):
        with self.lock:
            return list(self._read().values())

    def _request(self, url, maximum):
        request = Request(url, headers={"User-Agent": "ShopMate/1.0 (Home Assistant shopping integration)"})
        # Network requests run in the executor, including TLS setup.
        if self.opener is None:
            self.opener = build_opener(NoRedirect())
        with self.opener.open(request, timeout=6) as response:
            content = response.read(maximum + 1)
            if len(content) > maximum:
                raise ValueError("Provider response exceeds size limit")
            return content, response.headers.get_content_type()

    def lookup(self, value, online):
        code = normalize_ean(value)
        with self.lock:
            packages = self._read()
            if code in packages:
                return {"product": packages[code], "lookup_source": "cache"}
            if not online:
                return {"product": None, "lookup_source": "local"}
            now = monotonic()
            if now - self.last_lookup < 4.2:
                raise ValueError("Wait a few seconds before the next online lookup")
            self.last_lookup = now
            query = urlencode({"fields": OFF_FIELDS})
            url = f"https://world.openfoodfacts.org/api/v2/product/{code}.json?{query}"
            try:
                content, _ = self._request(url, 512 * 1024)
            except HTTPError as error:
                if error.code != 404:
                    raise
                return {"product": None, "lookup_source": "open_food_facts"}
            result = json.loads(content)
            raw = result.get("product")
            if result.get("status") != 1 or not isinstance(raw, dict):
                return {"product": None, "lookup_source": "open_food_facts"}
            package = package_from_off(code, raw)
            image_url = package.pop("remote_image")
            if image_url:
                try:
                    image, mime = self._request(image_url, MAX_IMAGE)
                    extension = next((key for key, kind in IMAGE_TYPES.items() if kind == mime), None)
                    if extension and image:
                        filename = f"{code}.{extension}"
                        atomic_write(self.directory / "images" / filename, image)
                        package["image"] = filename
                except (OSError, ValueError):
                    _LOGGER.debug("ShopMate could not cache a product image", exc_info=True)
            packages[code] = package
            self._write(packages)
            return {"product": package, "lookup_source": "open_food_facts"}

    def create(self, value, name, brand, quantity, aliases):
        code = normalize_ean(value)
        title = clean_text(name)
        if not title:
            raise ValueError("Product name is required")
        with self.lock:
            packages = self._read()
            if code in packages:
                raise ValueError("Barcode already exists")
            package = {"ean": code, "name": title, "names": {}, "brand": clean_text(brand),
                       "quantity": clean_text(quantity, 100), "categories": [], "source": "local",
                       "aliases": list(dict.fromkeys(filter(None, map(clean_text, aliases))))}
            packages[code] = package
            self._write(packages)
            return package

    def image(self, name):
        if not re.fullmatch(r"(?:[0-9]{8}|[0-9]{13})\.(?:jpg|png|webp)", name):
            raise ValueError("Invalid image name")
        with (self.directory / "images" / name).open("rb") as handle:
            data = handle.read(MAX_IMAGE + 1)
        if len(data) > MAX_IMAGE:
            raise ValueError("Cached image is too large")
        return {"mime": IMAGE_TYPES[name.rsplit(".", 1)[1]], "base64": base64.b64encode(data).decode("ascii")}


async def _run(hass, connection, msg, method, *args):
    try:
        result = await hass.async_add_executor_job(method, *args)
    except ValueError as error:
        connection.send_error(msg["id"], "invalid_catalogue_request", str(error))
    except OSError:
        _LOGGER.debug("ShopMate catalogue provider or storage unavailable", exc_info=True)
        connection.send_error(msg["id"], "catalogue_unavailable", "Catalogue temporarily unavailable")
    else:
        connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): "shopmate/catalogue/list"})
@websocket_api.async_response
async def ws_list(hass, connection, msg):
    await _run(hass, connection, msg, hass.data[_KEY].all)


@websocket_api.websocket_command({vol.Required("type"): "shopmate/catalogue/lookup",
                                  vol.Required("ean"): vol.All(str, vol.Length(min=8, max=30)),
                                  vol.Optional("online", default=False): bool})
@websocket_api.async_response
async def ws_lookup(hass, connection, msg):
    await _run(hass, connection, msg, hass.data[_KEY].lookup, msg["ean"], msg["online"])


@websocket_api.websocket_command({vol.Required("type"): "shopmate/catalogue/create",
                                  vol.Required("ean"): vol.All(str, vol.Length(min=8, max=30)),
                                  vol.Required("name"): vol.All(str, vol.Length(min=1, max=200)),
                                  vol.Optional("brand", default=""): vol.All(str, vol.Length(max=200)),
                                  vol.Optional("quantity", default=""): vol.All(str, vol.Length(max=100)),
                                  vol.Optional("aliases", default=list): vol.All([vol.All(str, vol.Length(max=200))], vol.Length(max=25))})
@websocket_api.async_response
async def ws_create(hass, connection, msg):
    await _run(hass, connection, msg, hass.data[_KEY].create,
               msg["ean"], msg["name"], msg["brand"], msg["quantity"], msg["aliases"])


@websocket_api.websocket_command({vol.Required("type"): "shopmate/catalogue/image",
                                  vol.Required("name"): vol.All(str, vol.Length(max=18))})
@websocket_api.async_response
async def ws_image(hass, connection, msg):
    await _run(hass, connection, msg, hass.data[_KEY].image, msg["name"])


def async_register_catalogue(hass):
    if _KEY in hass.data:
        return
    hass.data[_KEY] = Catalogue(Path(hass.config.path("shopmate", "catalogue")))
    for command in (ws_list, ws_lookup, ws_create, ws_image):
        websocket_api.async_register_command(hass, command)
