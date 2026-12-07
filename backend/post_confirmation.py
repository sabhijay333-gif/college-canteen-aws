"""Cognito PostConfirmation Trigger — Auto-assign newly confirmed users to 'Student' group."""

from __future__ import annotations

import os
from typing import Any

import boto3

cognito = boto3.client("cognito-idp")
DEFAULT_GROUP = os.environ.get("DEFAULT_GROUP", "Student")


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Add new Cognito user to the Student group upon email confirmation."""
    user_pool_id = event.get("userPoolId")
    username = event.get("userName")
    trigger_source = event.get("triggerSource", "")

    if user_pool_id and username and trigger_source == "PostConfirmation_ConfirmSignUp":
        cognito.admin_add_user_to_group(
            UserPoolId=user_pool_id,
            Username=username,
            GroupName=DEFAULT_GROUP,
        )
    return event
