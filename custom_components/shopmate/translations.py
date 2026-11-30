TRANSLATIONS = {
    "pl": {
        "products": {
            "milk": "Mleko",
            "eggs": "Jajka",
            "bread": "Chleb",
            "chicken_breast": "Pierś z kurczaka",
        },
        "aliases": {
            "milk": [
                "mleko", "mleko pełne", "mleko świeże",
                "mleko 1 litr", "mleko 2 litry"
            ],
            "eggs": ["jajka", "jaja", "jajko"],
            "bread": ["chleb", "pieczywo", "bochenek"],
            "chicken_breast": [
                "pierś z kurczaka", "kurczak",
                "filet z kurczaka", "piersi z kurczaka"
            ],
        },
        "categories": {
            "meat": "Mięso",
            "dairy": "Nabiał",
            "vegetables": "Warzywa i owoce",
            "bakery": "Pieczywo",
            "household": "Chemia i dom",
        },
        "packs": {
            "milk": {
                "500ml": "500 ml",
                "1l": "1 litr",
                "1.5l": "1,5 litra",
                "2l": "2 litry",
            },
            "eggs": {
                "6": "6 sztuk",
                "10": "10 sztuk",
                "12": "12 sztuk",
            },
            "chicken_breast": {
                "small": "Mała paczka",
                "normal": "Normalna paczka",
                "large": "Duża paczka",
            },
        },
        "units": {
            "pack": "paczka",
            "litre": "litr",
            "pieces": "sztuki",
        },
        "priorities": {
            "immediate": "Natychmiast",
            "nearby": "W pobliżu sklepu",
            "next_trip": "Przy następnych zakupach",
        },
    },

    "en": {
        "products": {
            "milk": "Milk",
            "eggs": "Eggs",
            "bread": "Bread",
            "chicken_breast": "Chicken breast",
        },
        "aliases": {
            "milk": [
                "milk", "whole milk", "fresh milk",
                "1 litre milk", "2 litre milk"
            ],
            "eggs": ["eggs", "egg"],
            "bread": ["bread", "loaf"],
            "chicken_breast": [
                "chicken breast", "chicken",
                "chicken fillet"
            ],
        },
        "categories": {
            "meat": "Meat",
            "dairy": "Dairy",
            "vegetables": "Fruit and vegetables",
            "bakery": "Bakery",
            "household": "Household and cleaning",
        },
        "packs": {
            "milk": {
                "500ml": "500 ml",
                "1l": "1 litre",
                "1.5l": "1.5 litres",
                "2l": "2 litres",
            },
            "eggs": {
                "6": "6 eggs",
                "10": "10 eggs",
                "12": "12 eggs",
            },
            "chicken_breast": {
                "small": "Small pack",
                "normal": "Regular pack",
                "large": "Large pack",
            },
        },
        "units": {
            "pack": "pack",
            "litre": "litre",
            "pieces": "pieces",
        },
        "priorities": {
            "immediate": "Immediate",
            "nearby": "Near a shop",
            "next_trip": "Next shopping trip",
        },
    },

    "de": {
        "products": {
            "milk": "Milch",
            "eggs": "Eier",
            "bread": "Brot",
            "chicken_breast": "Hähnchenbrust",
        },
        "aliases": {
            "milk": [
                "milch", "vollmilch", "frische milch",
                "1 liter milch", "2 liter milch"
            ],
            "eggs": ["eier", "ei"],
            "bread": ["brot", "laib"],
            "chicken_breast": [
                "hähnchenbrust", "hähnchen",
                "hähnchenfilet"
            ],
        },
        "categories": {
            "meat": "Fleisch",
            "dairy": "Milchprodukte",
            "vegetables": "Obst und Gemüse",
            "bakery": "Backwaren",
            "household": "Haushalt und Reinigung",
        },
        "packs": {
            "milk": {
                "500ml": "500 ml",
                "1l": "1 Liter",
                "1.5l": "1,5 Liter",
                "2l": "2 Liter",
            },
            "eggs": {
                "6": "6 Eier",
                "10": "10 Eier",
                "12": "12 Eier",
            },
            "chicken_breast": {
                "small": "Kleine Packung",
                "normal": "Normale Packung",
                "large": "Große Packung",
            },
        },
        "units": {
            "pack": "Packung",
            "litre": "Liter",
            "pieces": "Stück",
        },
        "priorities": {
            "immediate": "Sofort",
            "nearby": "In der Nähe eines Geschäfts",
            "next_trip": "Beim nächsten Einkauf",
        },
    },

    "es": {
        "products": {
            "milk": "Leche",
            "eggs": "Huevos",
            "bread": "Pan",
            "chicken_breast": "Pechuga de pollo",
        },
        "aliases": {
            "milk": [
                "leche", "leche entera", "leche fresca",
                "leche de 1 litro", "leche de 2 litros"
            ],
            "eggs": ["huevos", "huevo"],
            "bread": ["pan", "hogaza"],
            "chicken_breast": [
                "pechuga de pollo", "pollo",
                "filete de pollo"
            ],
        },
        "categories": {
            "meat": "Carne",
            "dairy": "Lácteos",
            "vegetables": "Frutas y verduras",
            "bakery": "Panadería",
            "household": "Hogar y limpieza",
        },
        "packs": {
            "milk": {
                "500ml": "500 ml",
                "1l": "1 litro",
                "1.5l": "1,5 litros",
                "2l": "2 litros",
            },
            "eggs": {
                "6": "6 huevos",
                "10": "10 huevos",
                "12": "12 huevos",
            },
            "chicken_breast": {
                "small": "Paquete pequeño",
                "normal": "Paquete normal",
                "large": "Paquete grande",
            },
        },
        "units": {
            "pack": "paquete",
            "litre": "litro",
            "pieces": "unidades",
        },
        "priorities": {
            "immediate": "Inmediato",
            "nearby": "Cerca de una tienda",
            "next_trip": "En la próxima compra",
        },
    },
}
import unicodedata


SUPPORTED_LANGUAGES = ("pl", "en", "de", "es")


def normalize_name(name):
    """Normalize names for multilingual matching."""
    name = str(name).strip().casefold()
    name = unicodedata.normalize("NFKD", name)

    name = "".join(
        char for char in name
        if not unicodedata.combining(char)
    )

    return " ".join(name.split())


def get_language(hass, entry):
    """Get selected ShopMate language."""
    language = entry.options.get("language", "auto")

    if language == "auto":
        language = hass.config.language

    language = str(language).lower().replace("_", "-")
    language = language.split("-")[0]

    if language not in SUPPORTED_LANGUAGES:
        return "en"

    return language


def translate_product(product, language):
    """Return translated product name."""
    product_id = product.get("id", "")

    return (
        TRANSLATIONS.get(language, TRANSLATIONS["en"])
        .get("products", {})
        .get(product_id, product.get("name", product_id))
    )


def translate_category(category_id, language):
    """Return translated category name."""
    return (
        TRANSLATIONS.get(language, TRANSLATIONS["en"])
        .get("categories", {})
        .get(category_id, category_id)
    )


def translate_pack(product_id, pack_id, language, fallback=""):
    """Return translated product pack."""
    return (
        TRANSLATIONS.get(language, TRANSLATIONS["en"])
        .get("packs", {})
        .get(product_id, {})
        .get(pack_id, fallback)
    )


def translate_unit(unit_id, language):
    """Return translated unit."""
    return (
        TRANSLATIONS.get(language, TRANSLATIONS["en"])
        .get("units", {})
        .get(unit_id, unit_id)
    )


def translate_priority(priority, language):
    """Return translated purchase priority."""
    normalized = normalize_name(priority)

    priority_ids = {
        "immediate": "immediate",
        "natychmiast": "immediate",
        "nearby": "nearby",
        "nearby store": "nearby",
        "w poblizu sklepu": "nearby",
        "next trip": "next_trip",
        "next shopping trip": "next_trip",
        "przy nastepnych zakupach": "next_trip",
    }

    priority_id = priority_ids.get(normalized, normalized)

    return (
        TRANSLATIONS.get(language, TRANSLATIONS["en"])
        .get("priorities", {})
        .get(priority_id, priority)
    )


def resolve_product(products, product_name):
    """Find a product using ID, name or aliases in any language."""
    normalized = normalize_name(product_name)

    for product in products:
        product_id = product.get("id", "")

        names = [
            product_id,
            product.get("name", ""),
        ]

        for language_data in TRANSLATIONS.values():
            names.append(
                language_data.get("products", {}).get(product_id, "")
            )

            names.extend(
                language_data.get("aliases", {}).get(product_id, [])
            )

        names.extend(product.get("aliases", []))

        for name in names:
            if name and normalize_name(name) == normalized:
                return product

    return None