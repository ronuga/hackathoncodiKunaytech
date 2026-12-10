import os
import time
from decimal import Decimal
from functools import lru_cache
from typing import Any

import boto3
from boto3.dynamodb.conditions import ConditionBase, Key
from boto3.dynamodb.types import Binary
from botocore.exceptions import ClientError

USER_INDEX = "por-usuario"
MAX_TRANSACTION = 100

Item = dict[str, Any]


def now_ms() -> int:
    return time.time_ns() // 1_000_000


@lru_cache(maxsize=1)
def table() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])


def get(pk: str, sk: str) -> Item | None:
    item = table().get_item(Key={"pk": pk, "sk": sk}, ConsistentRead=True).get("Item")
    return _plain(item) if item else None


def put(item: Item) -> None:
    table().put_item(Item=_present(item))


def put_new(item: Item) -> bool:
    try:
        table().put_item(Item=_present(item), ConditionExpression="attribute_not_exists(pk)")
    except ClientError as error:
        _ignore_lost_condition(error)
        return False
    return True


def delete(pk: str, sk: str) -> None:
    table().delete_item(Key={"pk": pk, "sk": sk})


def update(
    pk: str,
    sk: str,
    values: Item,
    remove: tuple[str, ...] = (),
    condition: ConditionBase | None = None,
) -> Item | None:
    values = _present(values)
    expression = "SET " + ", ".join(f"#{name} = :{name}" for name in values)
    if remove:
        expression += " REMOVE " + ", ".join(f"#{name}" for name in remove)
    request: dict[str, Any] = {
        "Key": {"pk": pk, "sk": sk},
        "UpdateExpression": expression,
        "ExpressionAttributeNames": {f"#{name}": name for name in (*values, *remove)},
        "ExpressionAttributeValues": {f":{name}": value for name, value in values.items()},
        "ReturnValues": "ALL_NEW",
    }
    if condition is not None:
        request["ConditionExpression"] = condition
    try:
        return _plain(table().update_item(**request)["Attributes"])
    except ClientError as error:
        _ignore_lost_condition(error)
        return None


def put_together(items: list[Item]) -> None:
    _write_together([{"Put": {"Item": _present(item)}} for item in items])


def delete_together(keys: list[tuple[str, str]]) -> None:
    _write_together([{"Delete": {"Key": {"pk": pk, "sk": sk}}} for pk, sk in keys])


def children(pk: str, prefix: str) -> list[Item]:
    return _query(
        KeyConditionExpression=Key("pk").eq(pk) & Key("sk").begins_with(prefix),
        ConsistentRead=True,
    )


def charges_of(user_id: str, since: int = 0) -> list[Item]:
    return _query(
        IndexName=USER_INDEX,
        KeyConditionExpression=Key("user_pk").eq(f"USER#{user_id}")
        & Key("user_sk").gte(f"{since:013d}"),
        ScanIndexForward=False,
    )


def _write_together(operations: list[dict[str, Any]]) -> None:
    for start in range(0, len(operations), MAX_TRANSACTION):
        batch = operations[start : start + MAX_TRANSACTION]
        for operation in batch:
            for request in operation.values():
                request["TableName"] = table().name
        table().meta.client.transact_write_items(TransactItems=batch)


def _query(**request: Any) -> list[Item]:
    items: list[Item] = []
    while True:
        page = table().query(**request)
        items.extend(_plain(item) for item in page["Items"])
        if "LastEvaluatedKey" not in page:
            return items
        request["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _ignore_lost_condition(error: ClientError) -> None:
    if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
        raise error


def _present(item: Item) -> Item:
    return {name: value for name, value in item.items() if value is not None}


def _plain(item: Item) -> Item:
    return {name: _plain_value(value) for name, value in item.items()}


def _plain_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value)
    if isinstance(value, Binary):
        return bytes(value.value)
    if isinstance(value, dict):
        return _plain(value)
    if isinstance(value, list):
        return [_plain_value(item) for item in value]
    return value
