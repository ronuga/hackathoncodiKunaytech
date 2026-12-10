import os
from functools import lru_cache
from typing import Any

import boto3


@lru_cache(maxsize=1)
def _kms() -> Any:
    return boto3.client("kms")


def seal(user_id: str, api_key: str) -> bytes:
    result = _kms().encrypt(
        KeyId=os.environ["PEY_KEY_ID"],
        Plaintext=api_key.encode(),
        EncryptionContext={"user": user_id},
    )
    return result["CiphertextBlob"]


def unseal(user_id: str, sealed_key: bytes) -> str:
    result = _kms().decrypt(
        KeyId=os.environ["PEY_KEY_ID"],
        CiphertextBlob=sealed_key,
        EncryptionContext={"user": user_id},
    )
    return result["Plaintext"].decode()
