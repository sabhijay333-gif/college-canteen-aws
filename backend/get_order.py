"""GET /orders/{id} — Fetch a single order for the student owner or canteen staff."""

from __future__ import annotations

import os
from typing import Any

from common import dynamodb, has_any_role, require_role, response

ORDERS_TABLE = os.environ.get("ORDERS_TABLE", "Orders")


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Return order details if caller is Staff/Admin or the Student who placed it."""
    user, err = require_role(event, {"Student", "Staff", "Admin"})
    if err or user is None:
        return err

    order_id = ((event.get("pathParameters") or {}).get("id") or "").strip()
    if not order_id or order_id.startswith("COUNTER#"):
        return response(400, {"error": "Invalid order id."})

    table = dynamodb.Table(ORDERS_TABLE)
    res = table.get_item(Key={"orderId": order_id})
    order = res.get("Item")
    if not order:
        return response(404, {"error": f"Order '{order_id}' not found."})

    if not has_any_role(user, {"Staff", "Admin"}) and order.get("userId") != user["userId"]:
        return response(403, {"error": "Forbidden: you can only view your own orders."})

    return response(200, {"order": order})
