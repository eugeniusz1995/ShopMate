"""Local versioned catalogue and history used by ShopMate."""

import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock

_LOCK = RLock()
_SCHEMA = 2
_SEED = Path(__file__).with_name("starter_catalogue.json")
_SHAPES = {
    "products": list, "history": list, "shops": list, "shop_modes": list,
    "purchase_priorities": list, "categories": list, "settings": dict,
}


def database_path(hass):
    return Path(hass.config.path("shopmate", "database", "products.json"))


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(data, file, ensure_ascii=False, indent=2, allow_nan=False)
            file.flush()
            os.fsync(file.fileno())
        except Exception:
            file.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def load_database(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError("ShopMate catalogue could not be read. Restore it from a backup.") from exc
    if not isinstance(data, dict) or type(data.get("version", 1)) is not int or data.get("version", 1) not in (1, _SCHEMA):
        raise ValueError("Unsupported ShopMate catalogue version")
    for key, shape in _SHAPES.items():
        if key in data and not isinstance(data[key], shape):
            raise ValueError(f"Invalid ShopMate catalogue field: {key}")
    if any(not isinstance(item, dict) for key in ("products", "history", "categories", "shops") for item in data.get(key, ())):
        raise ValueError("Invalid ShopMate catalogue row")
    return data


def initialize_storage(path, catalogue_directory):
    """Initialize absent files and migrate older catalogues without replacing data."""
    with _LOCK:
        if path.exists():
            current = load_database(path)
            if current.get("version", 1) < _SCHEMA:
                for key, shape in _SHAPES.items():
                    current.setdefault(key, shape())
                current["version"] = _SCHEMA
                atomic_json(path, current)
        else:
            atomic_json(path, load_database(_SEED))
        (catalogue_directory / "images").mkdir(parents=True, exist_ok=True)
        packages = catalogue_directory / "packages.json"
        if not packages.exists():
            atomic_json(packages, {"version": 1, "packages": {}})


def append_record(path, make_record):
    """Read, construct and commit an event under the same lock."""
    with _LOCK:
        data = load_database(path)
        record = make_record(data)
        data.setdefault("history", []).append(record)
        atomic_json(path, data)
        return record
