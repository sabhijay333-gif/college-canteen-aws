"""Seed sample menu items into the DynamoDB MenuItems table."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import boto3

REGION = os.environ.get("AWS_REGION", "ap-south-1")
MENU_TABLE = os.environ.get("MENU_TABLE", "MenuItems")


def main() -> None:
    sample_path = Path(__file__).with_name("sample-menu.json")
    items = json.loads(sample_path.read_text(encoding="utf-8"))

    dynamodb = boto3.resource("dynamodb", region_name=REGION)
    table = dynamodb.Table(MENU_TABLE)
    now = datetime.now(timezone.utc).isoformat()

    with table.batch_writer() as batch:
        for item in items:
            batch.put_item(
                Item={
                    "itemId": item["itemId"],
                    "name": item["name"],
                    "category": item["category"],
                    "price": Decimal(str(item["price"])),
                    "isAvailable": bool(item["isAvailable"]),
                    "imageUrl": item.get("imageUrl", ""),
                    "updatedAt": now,
                }
            )
    print(f"Seeded {len(items)} items into {MENU_TABLE} ({REGION}).")


if __name__ == "__main__":
    main()
