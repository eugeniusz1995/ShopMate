"""Scale recipe ingredients and allocate compatible stock without double counting."""

from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_DOWN, ROUND_HALF_UP
from unicodedata import normalize

UNITS = {
    "pcs": ("count", Decimal(1)),
    "packs": ("pack", Decimal(1)),
    "g": ("mass", Decimal(1)),
    "kg": ("mass", Decimal(1000)),
    "ml": ("volume", Decimal(1)),
    "l": ("volume", Decimal(1000)),
}
PRECISION = Decimal("0.001")


def amount(value):
    """Convert a finite nonnegative quantity into a bounded decimal."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
        raise ValueError("Invalid quantity")
    try:
        result = Decimal(str(value))
    except InvalidOperation as error:
        raise ValueError("Invalid quantity") from error
    if not result.is_finite() or not 0 <= result <= 1_000_000:
        raise ValueError("Quantity out of range")
    return result


def name_key(value):
    return " ".join(normalize("NFKC", value).casefold().split())


def expiry_order(entry):
    """Consume expiring batches first, then older batches without an expiry."""
    key, item = entry
    return (item.get("expiry") or date.max.isoformat(), item.get("added", ""), key)


def plan(recipe, target_servings, items, *, today=None):
    """Preview scaled ingredients, shortages and stock deductions without writing."""
    base_servings = amount(recipe["servings"])
    servings = amount(target_servings)
    if not base_servings or not servings or servings > 500:
        raise ValueError("Servings out of range")
    ratio = servings / base_servings
    today = today or date.today()
    batches = sorted(items.items(), key=expiry_order)
    remaining = {key: amount(item["quantity"]) for key, item in batches}
    deductions = {}
    ingredients = []
    for ingredient in recipe["ingredients"]:
        unit = ingredient["unit"]
        dimension, factor = UNITS[unit]
        required = (amount(ingredient["quantity"]) * ratio).quantize(PRECISION, rounding=ROUND_HALF_UP)
        missing_base = required * factor
        product = ingredient.get("product", "")
        label = name_key(ingredient["name"])
        for key, batch in batches:
            if missing_base <= 0:
                break
            expiry = batch.get("expiry")
            if expiry and expiry < today.isoformat():
                continue
            matches = batch.get("product") == product if product else name_key(batch["name"]) == label
            batch_unit = UNITS.get(batch.get("unit"))
            if not matches or not batch_unit or batch_unit[0] != dimension:
                continue
            batch_factor = batch_unit[1]
            quantity = min(remaining[key], missing_base / batch_factor).quantize(PRECISION, rounding=ROUND_DOWN)
            if quantity <= 0:
                continue
            missing_base -= quantity * batch_factor
            remaining[key] -= quantity
            deductions[key] = deductions.get(key, Decimal(0)) + quantity
        missing = missing_base / factor
        ingredients.append({
            **ingredient,
            "required": float(required),
            "available": float(required - missing),
            "missing": float(missing),
        })
    return {"ingredients": ingredients, "deductions": deductions}
