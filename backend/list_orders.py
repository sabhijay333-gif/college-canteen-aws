"""GET /orders?status= — List orders for Staff dashboard and Admin sales summary."""

from __future__ import annotations

import os
from typing import Any

from boto3.dynamodb.conditions import Attr, Key

from common import dynamodb, require_role, response

ORDERS_TABLE = os.environ.get("ORDERS_TABLE", "Orders")
STATUS_ORDERS_INDEX = os.environ.get("STATUS_ORDERS_INDEX", "StatusOrdersIndex")
VALID_STATUSES = {"PLACED", "PREPARING", "READY", "COMPLETED", "CANCELLED"}


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Return orders filtered by status (via GSI) or all orders (for Admin/Staff)."""
    _, err = require_role(event, {"Staff", "Admin"})
    if err:
        return err

    params = event.get("queryStringParameters") or {}
    status = (params.get("status") or "").strip().upper()
    table = dynamodb.Table(ORDERS_TABLE)

    if status and status != "ALL":
        if status not in VALID_STATUSES:
            return response(400, {"error": f"Invalid status. Allowed: {sorted(VALID_STATUSES)}"})
        res = table.query(
            IndexName=STATUS_ORDERS_INDEX,
            KeyConditionExpression=Key("status").eq(status),
            ScanIndexForward=False,
            Limit=100,
        )
        return response(200, {"orders": res.get("Items", [])})

    items: list[dict[str, Any]] = []
    scan_kwargs: dict[str, Any] = {"FilterExpression": Attr("status").exists()}
    res = table.scan(**scan_kwargs)
    items.extend(res.get("Items", []))

    while "LastEvaluatedKey" in res:
        scan_kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]
        res = table.scan(**scan_kwargs)
        items.extend(res.get("Items", []))

    items.sort(key=lambda o: o.get("createdAt", ""), reverse=True)
    return response(200, {"orders": items})
