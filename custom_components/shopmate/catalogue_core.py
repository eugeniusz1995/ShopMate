"""Validation and mapping for ShopMate product packages."""

import re
from urllib.parse import urlsplit

OFF_FIELDS = (
    "product_name,product_name_en,product_name_pl,generic_name,"
    "generic_name_en,generic_name_pl,brands,categories_tags,quantity,"
    "product_quantity,product_quantity_unit,image_front_small_url,image_front_url"
)


def normalize_ean(value: str) -> str:
    """Validate an EAN-8, UPC-A or EAN-13 and preserve leading zeros."""
    code = value.strip()
    if not re.fullmatch(r"(?:[0-9]{8}|[0-9]{12,13})", code):
        raise ValueError("Expected an EAN-8, UPC-A or EAN-13 barcode")
    weighted = sum(
        int(digit) * (3 if index % 2 == 0 else 1)
        for index, digit in enumerate(reversed(code[:-1]))
    )
    if (weighted + int(code[-1])) % 10:
        raise ValueError("Invalid barcode check digit")
    return code.zfill(13) if len(code) == 12 else code


def image_url(value: str) -> str:
    """Accept only HTTPS product images supplied by the Open Food Facts CDN."""
    try:
        url = urlsplit(value)
        trusted = (
            url.scheme == "https"
            and url.hostname == "images.openfoodfacts.org"
            and url.port in (None, 443)
            and not url.username
            and not url.password
            and url.path.startswith("/images/products/")
        )
    except ValueError:
        return ""
    return value if trusted else ""


def clean_text(value: object, limit: int = 200) -> str:
    """Bound plain text received from a provider or from the product form."""
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def package_from_off(code: str, product: dict) -> dict:
    """Map a provider record to a package, independently of ShopMate product IDs."""
    names = {
        lang: clean_text(product.get(f"product_name_{lang}"))
        for lang in ("en", "pl")
        if clean_text(product.get(f"product_name_{lang}"))
    }
    name = clean_text(product.get("product_name")) or names.get("en") or names.get("pl")
    aliases = list(dict.fromkeys(
        value for value in [
            *names.values(),
            *(clean_text(product.get(key)) for key in ("generic_name", "generic_name_en", "generic_name_pl")),
        ] if value and value != name
    ))
    categories = product.get("categories_tags")
    return {
        "ean": code,
        "name": name or code,
        "names": names,
        "aliases": aliases,
        "brand": clean_text(product.get("brands")),
        "categories": [tag for tag in categories if isinstance(tag, str)][:30] if isinstance(categories, list) else [],
        "quantity": clean_text(product.get("quantity")),
        "unit": clean_text(product.get("product_quantity_unit"), 20),
        "source": "open_food_facts",
        "source_url": f"https://world.openfoodfacts.org/product/{code}",
        "remote_image": next((
            approved for key in ("image_front_small_url", "image_front_url")
            if (approved := image_url(clean_text(product.get(key), 1000)))
        ), ""),
    }
