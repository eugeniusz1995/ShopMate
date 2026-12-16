"""Matching rules for repeated additions to shopping lists."""

from decimal import Decimal
import re

from .translations import normalize_name

MAX_QUANTITY = 100
_SIZE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(ml|l|kg|g|szt\.?|pcs?)", re.IGNORECASE)
_SUMMARY = re.compile(r"^(.+?) - (\d{1,3}) x (.+?) -\s+(.*)$")
_QUANTITY_SUFFIX = re.compile(r"^(.+?)\s+[×x]\s*(\d{1,3})\s*$", re.IGNORECASE)


def pack_key(value):
    """Compare equivalent sizes without changing what the user sees."""
    value = value.strip().casefold()
    if value in {"", "szt.", "szt", "pcs", "pc"}:
        return ""
    if match := _SIZE.fullmatch(value):
        number, unit = match.groups()
        amount = Decimal(number.replace(",", "."))
        if unit == "l":
            return amount * 1000, "ml"
        if unit == "kg":
            return amount * 1000, "g"
        return amount, "pcs" if unit.startswith(("szt", "pc")) else unit
    return normalize_name(value)


def shopping_summary(summary):
    """Read a ShopMate row or an existing native to-do item."""
    if match := _SUMMARY.fullmatch(summary):
        name, quantity, variant, context = match.groups()
        context = context.strip()
        if context == "-" or context.startswith("- "):
            return name, int(quantity), variant, "", context[1:].strip()
        shop, separator, priority = context.partition(" - ")
        if separator:
            return name, int(quantity), variant, shop, priority
        if context.endswith(" -"):
            return name, int(quantity), variant, context[:-2], ""
    if match := _QUANTITY_SUFFIX.fullmatch(summary):
        name, quantity = match.groups()
        return name, int(quantity), "", "", ""
    return summary, 1, "", "", ""


def shopping_context(variant, shop, priority):
    """Keep differently packed or tagged items separate."""
    return pack_key(variant), normalize_name(shop), normalize_name(priority)


def shopping_name_keys(name, aliases):
    """Match familiar product aliases and both card languages."""
    names = {normalize_name(name)}
    if isinstance(aliases, list):
        names.update(
            normalize_name(alias)
            for alias in aliases[:25]
            if isinstance(alias, str) and 0 < len(alias) <= 200
        )
    return names
