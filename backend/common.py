"""Shared utilities for AWS Lambda handlers in the College Canteen system."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import boto3

CORS_HEADERS = {
    "Access-Control-Allow-Origin": os.environ.get("ALLOWED_ORIGIN", "*"),
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Content-Type": "application/json",
}

dynamodb = boto3.resource("dynamodb")


class DecimalEncoder(json.JSONEncoder):
    """Serialize DynamoDB Decimal values into int or float JSON numbers."""

    def default(self, obj: Any) -> Any:
        if isinstance(obj, Decimal):
            return int(obj) if obj % 1 == 0 else float(obj)
        return super().default(obj)


def response(status_code: int, body: Any) -> dict[str, Any]:
    """Build a standard API Gateway proxy response with CORS headers."""
    return {
        "statusCode": status_code,
        "headers": CORS_HEADERS,
        "body": json.dumps(body, cls=DecimalEncoder),
    }


def parse_body(event: dict[str, Any]) -> dict[str, Any]:
    """Parse JSON request body safely; raise ValueError on invalid JSON."""
    raw = event.get("body")
    if not raw:
        return {}
    if isinstance(raw, dict):
        return raw
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Request body must be a JSON object.")
    return data


def get_user_context(event: dict[str, Any]) -> dict[str, Any]:
    """Extract userId, email, and Cognito groups from API Gateway claims."""
    claims = (
        event.get("requestContext", {})
        .get("authorizer", {})
        .get("claims", {})
    )
    raw_groups = claims.get("cognito:groups", [])
    if isinstance(raw_groups, str):
        groups = [g.strip() for g in raw_groups.split(",") if g.strip()]
    elif isinstance(raw_groups, list):
        groups = [str(g).strip() for g in raw_groups if str(g).strip()]
    else:
        groups = []

    return {
        "userId": claims.get("sub", ""),
        "email": claims.get("email", ""),
        "name": claims.get("name", claims.get("email", "User")),
        "groups": groups,
    }


def has_any_role(user: dict[str, Any], allowed_roles: set[str]) -> bool:
    """Return True if the authenticated user belongs to at least one allowed Cognito group."""
    return bool(set(user.get("groups", [])) & allowed_roles)


def require_role(event: dict[str, Any], allowed_roles: set[str]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Validate Cognito identity and group membership.

    Returns (user_context, None) when authorized, or (None, error_response).
    """
    user = get_user_context(event)
    if not user["userId"]:
        return None, response(401, {"error": "Unauthorized: missing Cognito user claims."})
    if allowed_roles and not has_any_role(user, allowed_roles):
        return None, response(
            403,
            {"error": f"Forbidden: requires one of {sorted(allowed_roles)} role(s)."},
        )
    return user, None


def utc_now_iso() -> str:
    """Return the current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()
