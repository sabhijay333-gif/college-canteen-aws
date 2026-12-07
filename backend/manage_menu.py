"""POST / PUT / DELETE /menu and /menu/{id} — Admin menu management."""

from __future__ import annotations

import os
import uuid
from decimal import Decimal, InvalidOperation
from typing import Any

from common import dynamodb, parse_body, require_role, response, utc_now_iso

MENU_TABLE = os.environ.get("MENU_TABLE", "MenuItems")
VALID_CATEGORIES = {"Snacks", "Meals", "Beverages"}


def _validate_item_payload(body: dict[str, Any], partial: bool = False) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize menu item fields."""
    cleaned: dict[str, Any] = {}

    if "name" in body or not partial:
        name = str(body.get("name", "")).strip()
        if not name:
            return None, "Field 'name' is required."
        cleaned["name"] = name

    if "category" in body or not partial:
        category = str(body.get("category", "")).strip()
        if category not in VALID_CATEGORIES:
            return None, f"Field 'category' must be one of {sorted(VALID_CATEGORIES)}."
        cleaned["category"] = category

    if "price" in body or not partial:
        try:
            price = Decimal(str(body.get("price")))
        except (InvalidOperation, TypeError, ValueError):
            return None, "Field 'price' must be a valid positive number."
        if price <= 0:
            return None, "Field 'price' must be greater than 0."
        cleaned["price"] = price

    if "isAvailable" in body:
        cleaned["isAvailable"] = bool(body["isAvailable"])
    elif not partial:
        cleaned["isAvailable"] = True

    if "imageUrl" in body:
        cleaned["imageUrl"] = str(body.get("imageUrl") or "").strip()
    elif not partial:
        cleaned["imageUrl"] = ""

    return cleaned, None


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Create, update, or delete menu items (Admin only)."""
    _, err = require_role(event, {"Admin"})
    if err:
        return err

    method = (event.get("httpMethod") or "").upper()
    path_params = event.get("pathParameters") or {}
    item_id = path_params.get("id")
    table = dynamodb.Table(MENU_TABLE)

    if method == "POST":
        try:
            body = parse_body(event)
        except ValueError as exc:
            return response(400, {"error": str(exc)})

        cleaned, val_err = _validate_item_payload(body, partial=False)
        if val_err or cleaned is None:
            return response(400, {"error": val_err})

        new_item = {
            "itemId": f"item_{uuid.uuid4().hex[:10]}",
            **cleaned,
            "updatedAt": utc_now_iso(),
        }
        table.put_item(Item=new_item)
        return response(201, {"item": new_item})

    if method == "PUT":
        if not item_id:
            return response(400, {"error": "Path parameter 'id' is required for PUT /menu/{id}."})
        try:
            body = parse_body(event)
        except ValueError as exc:
            return response(400, {"error": str(exc)})

        cleaned, val_err = _validate_item_payload(body, partial=True)
        if val_err or cleaned is None:
            return response(400, {"error": val_err})
        if not cleaned:
            return response(400, {"error": "No valid fields provided to update."})

        cleaned["updatedAt"] = utc_now_iso()
        expr_names: dict[str, str] = {}
        expr_values: dict[str, Any] = {}
        assignments: list[str] = []

        for idx, (key, val) in enumerate(cleaned.items()):
            name_placeholder = f"#f{idx}"
            val_placeholder = f":v{idx}"
            expr_names[name_placeholder] = key
            expr_values[val_placeholder] = val
            assignments.append(f"{name_placeholder} = {val_placeholder}")

        try:
            res = table.update_item(
                Key={"itemId": item_id},
                UpdateExpression="SET " + ", ".join(assignments),
                ConditionExpression="attribute_exists(itemId)",
                ExpressionAttributeNames=expr_names,
                ExpressionAttributeValues=expr_values,
                ReturnValues="ALL_NEW",
            )
        except table.meta.client.exceptions.ConditionalCheckFailedException:
            return response(404, {"error": f"Menu item '{item_id}' not found."})

        return response(200, {"item": res["Attributes"]})

    if method == "DELETE":
        if not item_id:
            return response(400, {"error": "Path parameter 'id' is required for DELETE /menu/{id}."})
        try:
            table.delete_item(
                Key={"itemId": item_id},
                ConditionExpression="attribute_exists(itemId)",
            )
        except table.meta.client.exceptions.ConditionalCheckFailedException:
            return response(404, {"error": f"Menu item '{item_id}' not found."})
        return response(200, {"deleted": True, "itemId": item_id})

    return response(405, {"error": f"Method {method} not allowed."})
