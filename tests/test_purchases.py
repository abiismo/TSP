"""Checkout API and persistent inventory checks with isolated SQLite."""

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode
from wsgiref.util import setup_testing_defaults

from app.auth import AuthStore
from app.main import application

EMAIL = "compras@example.test"
PASSWORD = "Prueba local de compra 2026!"


class PurchaseIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.baseline = Path(cls.temp.name) / "baseline.sqlite3"
        AuthStore(cls.baseline).create_user(EMAIL, PASSWORD, "Compra local")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def setUp(self):
        self.path = Path(self.temp.name) / "test.sqlite3"
        self.path.write_bytes(self.baseline.read_bytes())
        self.store = AuthStore(self.path)
        self.patch_store = patch("app.main.auth_store", self.store)
        self.patch_store.start()
        self.addCleanup(self.patch_store.stop)

    def request(self, path, method="GET", data=None, cookie="", csrf="", origin="http://127.0.0.1:8000", query=None):
        body = json.dumps(data if data is not None else {}).encode()
        environ = {}
        setup_testing_defaults(environ)
        environ.update({
            "PATH_INFO": path,
            "QUERY_STRING": urlencode(query or {}),
            "REQUEST_METHOD": method,
            "HTTP_HOST": "127.0.0.1:8000",
            "HTTP_ORIGIN": origin,
            "CONTENT_TYPE": "application/json",
            "CONTENT_LENGTH": str(len(body)),
            "HTTP_COOKIE": cookie,
            "HTTP_X_CSRF_TOKEN": csrf,
            "REMOTE_ADDR": "127.0.0.1",
            "wsgi.input": io.BytesIO(body),
        })
        response = {}

        def start_response(status, headers):
            response["status"] = int(status.split()[0])
            response["headers"] = dict(headers)

        response["body"] = json.loads(b"".join(application(environ, start_response)))
        return response

    def login(self):
        return self.request("/api/auth/login", "POST", {"email": EMAIL, "password": PASSWORD})

    @staticmethod
    def cookie(response):
        return response["headers"]["Set-Cookie"].split(";", 1)[0]

    def test_checkout_requires_session_and_csrf(self):
        payload = {"items": [{"id": "P001", "quantity": 1}]}
        self.assertEqual(self.request("/api/purchases", "POST", payload)["status"], 401)
        login = self.login()
        response = self.request("/api/purchases", "POST", payload, cookie=self.cookie(login))
        self.assertEqual(response["status"], 403)

    def test_checkout_records_total_and_decrements_stock(self):
        login = self.login()
        response = self.request("/api/purchases", "POST", {
            "items": [{"id": "P001", "quantity": 2}, {"id": "P003", "quantity": 1}],
        }, cookie=self.cookie(login), csrf=login["body"]["csrf_token"])
        self.assertEqual(response["status"], 201)
        self.assertEqual(response["body"]["total"], 288000)
        self.assertEqual(len(response["body"]["items"]), 2)
        with self.store.connection() as db:
            purchase = db.execute("SELECT user_id,total FROM purchases").fetchone()
            item_count = db.execute("SELECT COUNT(*) AS total FROM purchase_items").fetchone()["total"]
            stock = db.execute("SELECT stock FROM inventory WHERE product_id='P001'").fetchone()["stock"]
        self.assertEqual(purchase["user_id"], login["body"]["user"]["id"])
        self.assertEqual(purchase["total"], 288000)
        self.assertEqual(item_count, 2)
        self.assertEqual(stock, 10)
        catalog = self.request("/api/search/advanced", query={"q": "Alba"})["body"]
        self.assertEqual(catalog[0]["stock"], 10)

    def test_checkout_rejects_unavailable_stock_without_partial_purchase(self):
        login = self.login()
        response = self.request("/api/purchases", "POST", {
            "items": [{"id": "P001", "quantity": 2}, {"id": "P006", "quantity": 1}],
        }, cookie=self.cookie(login), csrf=login["body"]["csrf_token"])
        self.assertEqual(response["status"], 409)
        with self.store.connection() as db:
            purchases = db.execute("SELECT COUNT(*) AS total FROM purchases").fetchone()["total"]
            stock = db.execute("SELECT stock FROM inventory WHERE product_id='P001'").fetchone()["stock"]
        self.assertEqual(purchases, 0)
        self.assertEqual(stock, 12)

    def test_checkout_rejects_duplicate_or_invalid_lines(self):
        login = self.login()
        for items in [[], [{"id": "P001", "quantity": 1}, {"id": "P001", "quantity": 1}],
                      [{"id": "P001", "quantity": True}], [{"id": "unknown", "quantity": 1}]]:
            with self.subTest(items=items):
                response = self.request("/api/purchases", "POST", {"items": items},
                                         cookie=self.cookie(login), csrf=login["body"]["csrf_token"])
                self.assertEqual(response["status"], 400)


if __name__ == "__main__":
    unittest.main()
