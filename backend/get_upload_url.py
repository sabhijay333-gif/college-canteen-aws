"""POST /menu/upload-url — Generate presigned S3 PUT URL for food images (Admin)."""

from __future__ import annotations

import os
import uuid
from typing import Any

import boto3
from botocore.config import Config

from common import parse_body, require_role, response

IMAGES_BUCKET = os.environ.get("IMAGES_BUCKET", "")
AWS_REGION = os.environ.get("AWS_REGION", "ap-south-1")

ALLOWED_CONTENT_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

# Sign URLs against the regional endpoint (bucket.s3.<region>.amazonaws.com).
# The default global endpoint (bucket.s3.amazonaws.com) answers uploads to
# buckets outside us-east-1 with a 307 redirect that has no CORS headers,
# so the browser blocks the PUT with "Failed to fetch".
s3_client = boto3.client(
    "s3",
    region_name=AWS_REGION,
    endpoint_url=f"https://s3.{AWS_REGION}.amazonaws.com",
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Return a short-lived S3 presigned URL for direct browser upload."""
    _, err = require_role(event, {"Admin"})
    if err:
        return err

    if not IMAGES_BUCKET:
        return response(500, {"error": "IMAGES_BUCKET environment variable is not configured."})

    try:
        body = parse_body(event)
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    content_type = str(body.get("contentType", "image/jpeg")).strip().lower()
    if content_type not in ALLOWED_CONTENT_TYPES:
        return response(
            400,
            {"error": f"Unsupported contentType. Allowed: {sorted(ALLOWED_CONTENT_TYPES.keys())}"},
        )

    ext = ALLOWED_CONTENT_TYPES[content_type]
    object_key = f"menu-images/{uuid.uuid4().hex}.{ext}"

    upload_url = s3_client.generate_presigned_url(
        ClientMethod="put_object",
        Params={
            "Bucket": IMAGES_BUCKET,
            "Key": object_key,
            "ContentType": content_type,
        },
        ExpiresIn=300,
    )
    image_url = f"https://{IMAGES_BUCKET}.s3.{AWS_REGION}.amazonaws.com/{object_key}"

    return response(
        200,
        {
            "uploadUrl": upload_url,
            "imageUrl": image_url,
            "key": object_key,
            "expiresInSeconds": 300,
        },
    )
