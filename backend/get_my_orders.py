"""GET /orders/my — Return the signed-in student's order history."""

from __future__ import annotations

import os
from typing import Any

from boto3.dynamodb.conditions import Key

from common import dynamodb, require_role, response

ORDERS_TABLE = os.environ.get("ORDERS_TABLE", "Orders")
USER_ORDERS_INDEX = os.environ.get("USER_ORDERS_INDEX", "UserOrdersIndex")


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Query Orders by userId GSI ordered newest-first."""
    user, err = require_role(event, {"Student"})
    if err or user is None:
        return err

    table = dynamodb.Table(ORDERS_TABLE)
    res = table.query(
        IndexName=USER_ORDERS_INDEX,
        KeyConditionExpression=Key("userId").eq(user["userId"]),
        ScanIndexForward=False,
        Limit=50,
    )
    return response(200, {"orders": res.get("Items", [])})
