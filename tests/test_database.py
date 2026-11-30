from concurrent.futures import ThreadPoolExecutor
from importlib.util import spec_from_file_location, module_from_spec
import json
from pathlib import Path
import tempfile
import unittest

path = Path(__file__).resolve().parents[1] / "custom_components/shopmate/database.py"
spec = spec_from_file_location("shopmate_database", path)
db = module_from_spec(spec)
spec.loader.exec_module(db)


class StorageTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name) / "database/products.json"
        self.catalogue = Path(work.name) / "catalogue"

    def test_seed_and_restart_preserve_history(self):
        db.initialize_storage(self.path, self.catalogue)
        self.assertEqual(2, len(db.load_database(self.path)["products"]))
        self.assertTrue((self.catalogue / "images").is_dir())
        self.assertEqual({"version": 1, "packages": {}}, json.loads((self.catalogue / "packages.json").read_text()))
        db.append_record(self.path, lambda data: {"id": "qa"})
        prior = self.path.read_bytes()
        db.initialize_storage(self.path, self.catalogue)
        self.assertEqual(prior, self.path.read_bytes())

    def test_old_schema_adds_keys_and_preserves_unknown_fields(self):
        db.atomic_json(self.path, {"version": 1, "history": [{"id": "qa"}], "external": True})
        db.initialize_storage(self.path, self.catalogue)
        data = db.load_database(self.path)
        self.assertEqual(2, data["version"])
        self.assertEqual([{"id": "qa"}], data["history"])
        self.assertTrue(data["external"])

    def test_corrupt_future_or_invalid_catalogue_not_replaced(self):
        self.path.parent.mkdir()
        for raw in ("{broken", '{"version":99}', '{"products":42}', '{"history":[false]}'):
            self.path.write_text(raw)
            with self.assertRaises(ValueError):
                db.initialize_storage(self.path, self.catalogue)
            self.assertEqual(raw, self.path.read_text())

    def test_writes_do_not_lose_history(self):
        db.initialize_storage(self.path, self.catalogue)
        def add(n):
            db.append_record(self.path, lambda data: {"id": n})
        with ThreadPoolExecutor() as workers:
            list(workers.map(add, range(24)))
        self.assertEqual(set(range(24)), {row["id"] for row in db.load_database(self.path)["history"]})
