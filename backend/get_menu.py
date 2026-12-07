"""GET /menu — Return all canteen menu items from DynamoDB."""

from __future__ import annotations

import os
from typing import Any

from boto3.dynamodb.conditions import Attr

from common import dynamodb, require_role, response

MENU_TABLE = os.environ.get("MENU_TABLE", "MenuItems")


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """List menu items, optionally filtered by category or availability."""
    _, err = require_role(event, {"Student", "Staff", "Admin"})
    if err:
        return err

    params = event.get("queryStringParameters") or {}
    category = (params.get("category") or "").strip()
    available_only = (params.get("availableOnly") or "").lower() == "true"

    table = dynamodb.Table(MENU_TABLE)
    filter_expr = None

    if category and category.lower() != "all":
        filter_expr = Attr("category").eq(category)
    if available_only:
        avail_expr = Attr("isAvailable").eq(True)
        filter_expr = avail_expr if filter_expr is None else filter_expr & avail_expr

    scan_kwargs: dict[str, Any] = {}
    if filter_expr is not None:
        scan_kwargs["FilterExpression"] = filter_expr

    items: list[dict[str, Any]] = []
    result = table.scan(**scan_kwargs)
    items.extend(result.get("Items", []))

    while "LastEvaluatedKey" in result:
        scan_kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]
        result = table.scan(**scan_kwargs)
        items.extend(result.get("Items", []))

    items.sort(key=lambda item: (item.get("category", ""), item.get("name", "")))
    return response(200, {"items": items})
