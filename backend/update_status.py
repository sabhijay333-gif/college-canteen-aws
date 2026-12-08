"""PATCH /orders/{id}/status — Advance order lifecycle and notify student when READY."""

from __future__ import annotations

import os
from typing import Any

import boto3

from common import dynamodb, parse_body, require_role, response, utc_now_iso

ORDERS_TABLE = os.environ.get("ORDERS_TABLE", "Orders")
STUDENT_SNS_TOPIC_ARN = os.environ.get("STUDENT_SNS_TOPIC_ARN", "")

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "PLACED": {"PREPARING", "CANCELLED"},
    "PREPARING": {"READY", "CANCELLED"},
    "READY": {"COMPLETED"},
    "COMPLETED": set(),
    "CANCELLED": set(),
}

sns_client = boto3.client("sns")


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Update an order's status with strict lifecycle validation (Staff only)."""
    _, err = require_role(event, {"Staff"})
    if err:
        return err

    order_id = ((event.get("pathParameters") or {}).get("id") or "").strip()
    if not order_id or order_id.startswith("COUNTER#"):
        return response(400, {"error": "Invalid order id."})

    try:
        body = parse_body(event)
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    next_status = str(body.get("status", "")).strip().upper()
    if not next_status:
        return response(400, {"error": "Field 'status' is required."})

    table = dynamodb.Table(ORDERS_TABLE)
    existing = table.get_item(Key={"orderId": order_id}).get("Item")
    if not existing:
        return response(404, {"error": f"Order '{order_id}' not found."})

    current_status = existing.get("status", "")
    allowed_next = ALLOWED_TRANSITIONS.get(current_status, set())
    if next_status not in allowed_next:
        return response(
            400,
            {
                "error": (
                    f"Cannot transition order from '{current_status}' to '{next_status}'. "
                    f"Allowed next statuses: {sorted(allowed_next)}"
                )
            },
        )

    try:
        updated = table.update_item(
            Key={"orderId": order_id},
            UpdateExpression="SET #s = :next, updatedAt = :now",
            ConditionExpression="#s = :curr",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":next": next_status,
                ":curr": current_status,
                ":now": utc_now_iso(),
            },
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except table.meta.client.exceptions.ConditionalCheckFailedException:
        return response(409, {"error": "Order status changed concurrently. Please refresh and retry."})

    if next_status == "READY" and STUDENT_SNS_TOPIC_ARN:
        token_no = updated.get("tokenNo", order_id)
        student_email = str(updated.get("userEmail") or "").strip().lower()
        # The `email` attribute is matched against each student's subscription
        # filter policy, so SNS delivers this only to the student who ordered
        # (plus any unfiltered subscription, such as the deploy-time address).
        attributes = (
            {"email": {"DataType": "String", "StringValue": student_email}}
            if student_email
            else {}
        )
        sns_client.publish(
            TopicArn=STUDENT_SNS_TOPIC_ARN,
            MessageAttributes=attributes,
            Subject=f"Your Canteen Order {token_no} is Ready!",
            Message=(
                f"Hello {student_email or 'Student'},\n\n"
                f"Your order {token_no} (ID: {order_id}) is READY for pickup at the canteen counter!\n"
                f"Please show token {token_no} when collecting your food.\n"
            ),
        )

    return response(200, {"order": updated})
