"""POST /orders — Validate items server-side, compute total, issue token, and notify staff."""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import json

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from common import dynamodb, parse_body, require_role, response, utc_now_iso

MENU_TABLE = os.environ.get("MENU_TABLE", "MenuItems")
ORDERS_TABLE = os.environ.get("ORDERS_TABLE", "Orders")
STAFF_SNS_TOPIC_ARN = os.environ.get("STAFF_SNS_TOPIC_ARN", "")
STUDENT_SNS_TOPIC_ARN = os.environ.get("STUDENT_SNS_TOPIC_ARN", "")
VALID_PAYMENT_MODES = {"PAY_AT_COUNTER", "SIMULATED_UPI"}

sns_client = boto3.client("sns")


def _subscribe_student_to_ready_emails(email: str) -> str:
    """Subscribe the student's email to the Order Ready topic with a filter policy.

    The filter means SNS only delivers "ready" messages whose `email` message
    attribute equals this address, so each student gets only their own alerts.
    SNS treats a repeat subscribe with identical attributes as a no-op, so this
    is safe to call on every order (it also covers students who signed up
    before this feature existed).

    Returns "subscribed", "pending_confirmation" or "unavailable". Never raises:
    a notification problem must not stop the order from being placed.
    """
    if not STUDENT_SNS_TOPIC_ARN or not email:
        return "unavailable"
    try:
        res = sns_client.subscribe(
            TopicArn=STUDENT_SNS_TOPIC_ARN,
            Protocol="email",
            Endpoint=email,
            Attributes={
                "FilterPolicy": json.dumps({"email": [email]}),
                "FilterPolicyScope": "MessageAttributes",
            },
            ReturnSubscriptionArn=False,
        )
    except ClientError as exc:
        # The address may already be subscribed WITHOUT a filter (e.g. the
        # StudentAlertEmail set at deploy time); it already receives every alert.
        if "already exists with different attributes" in str(exc):
            return "subscribed"
        print(f"SNS subscribe failed for student: {exc}")
        return "unavailable"
    except BotoCoreError as exc:
        print(f"SNS subscribe failed for student: {exc}")
        return "unavailable"
    arn = str(res.get("SubscriptionArn", ""))
    return "pending_confirmation" if arn.lower().startswith("pending") else "subscribed"


def _next_token_number(orders_table: Any) -> str:
    """Atomically increment today's token counter in DynamoDB and return #A001..#A999."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    res = orders_table.update_item(
        Key={"orderId": f"COUNTER#{today}"},
        UpdateExpression="ADD seq :inc",
        ExpressionAttributeValues={":inc": Decimal(1)},
        ReturnValues="UPDATED_NEW",
    )
    seq = int(res["Attributes"]["seq"])
    return f"#A{seq:03d}"


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Place a new canteen order for the authenticated student."""
    user, err = require_role(event, {"Student"})
    if err or user is None:
        return err

    try:
        body = parse_body(event)
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        return response(400, {"error": "Field 'items' must be a non-empty list of {itemId, qty}."})

    payment_mode = str(body.get("paymentMode", "PAY_AT_COUNTER")).strip().upper()
    if payment_mode not in VALID_PAYMENT_MODES:
        return response(
            400,
            {"error": f"Invalid paymentMode. Allowed: {sorted(VALID_PAYMENT_MODES)}"},
        )

    # Merge duplicate itemIds cleanly before querying MenuItems
    requested_qty: dict[str, int] = {}
    for entry in raw_items:
        if not isinstance(entry, dict):
            return response(400, {"error": "Each item entry must be an object."})
        item_id = str(entry.get("itemId", "")).strip()
        qty = entry.get("qty")
        if not item_id or not isinstance(qty, int) or isinstance(qty, bool) or qty <= 0 or qty > 50:
            return response(400, {"error": "Each item requires a valid 'itemId' and integer 'qty' (1..50)."})
        requested_qty[item_id] = requested_qty.get(item_id, 0) + qty

    menu_table = dynamodb.Table(MENU_TABLE)
    orders_table = dynamodb.Table(ORDERS_TABLE)

    order_items: list[dict[str, Any]] = []
    total_amount = Decimal("0")

    for item_id, qty in requested_qty.items():
        res = menu_table.get_item(Key={"itemId": item_id})
        menu_item = res.get("Item")
        if not menu_item:
            return response(404, {"error": f"Menu item '{item_id}' does not exist."})
        if not menu_item.get("isAvailable", False):
            return response(400, {"error": f"Menu item '{menu_item.get('name', item_id)}' is currently unavailable."})

        unit_price = Decimal(str(menu_item["price"]))
        total_amount += unit_price * qty
        order_items.append(
            {
                "itemId": item_id,
                "name": menu_item["name"],
                "qty": qty,
                "price": unit_price,
            }
        )

    now = utc_now_iso()
    token_no = _next_token_number(orders_table)
    # Lower-cased so the SNS filter policy and the message attribute always match.
    student_email = (user["email"] or "").strip().lower()
    order = {
        "orderId": f"ord_{uuid.uuid4().hex[:12]}",
        "userId": user["userId"],
        "userEmail": student_email,
        "tokenNo": token_no,
        "items": order_items,
        "totalAmount": total_amount,
        "status": "PLACED",
        "paymentMode": payment_mode,
        "createdAt": now,
        "updatedAt": now,
    }
    orders_table.put_item(Item=order)

    if STAFF_SNS_TOPIC_ARN:
        summary = ", ".join(f"{it['name']} x{it['qty']}" for it in order_items)
        sns_client.publish(
            TopicArn=STAFF_SNS_TOPIC_ARN,
            Subject=f"New Canteen Order {token_no}",
            Message=(
                f"New order {token_no} received!\n"
                f"Order ID: {order['orderId']}\n"
                f"Student: {user['email'] or user['userId']}\n"
                f"Items: {summary}\n"
                f"Total: Rs. {total_amount}\n"
                f"Payment: {payment_mode}\n"
            ),
        )

    ready_email = _subscribe_student_to_ready_emails(student_email)

    return response(201, {"order": order, "readyEmail": ready_email})
