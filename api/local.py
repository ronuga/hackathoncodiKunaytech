import base64
import importlib
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlsplit

import boto3
from dotenv import load_dotenv
from moto import mock_aws

load_dotenv(Path(__file__).with_name(".env"))

PORT = int(os.environ.get("PORT", "3200"))
FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:4300")
FUNCTIONS = (
    "assistant",
    "auth",
    "charges",
    "customers",
    "health",
    "loyalty",
    "pey",
    "profiles",
    "promotions",
    "teams",
)


def prepare_aws() -> None:
    os.environ.update(
        AWS_ACCESS_KEY_ID="local",
        AWS_SECRET_ACCESS_KEY="local",
        AWS_DEFAULT_REGION="us-east-1",
        TABLE_NAME="cobra",
        APP_SECRET="cobra",
        APP_URL_PARAMETER="/cobra/app-url",
    )
    os.environ.setdefault("BEDROCK_ENABLED", "0")
    boto3.client("dynamodb").create_table(
        TableName="cobra",
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": name, "AttributeType": "S"}
            for name in ("pk", "sk", "user_pk", "user_sk")
        ],
        KeySchema=[
            {"AttributeName": "pk", "KeyType": "HASH"},
            {"AttributeName": "sk", "KeyType": "RANGE"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "por-usuario",
                "KeySchema": [
                    {"AttributeName": "user_pk", "KeyType": "HASH"},
                    {"AttributeName": "user_sk", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    )
    key = boto3.client("kms").create_key()
    os.environ["PEY_KEY_ID"] = key["KeyMetadata"]["Arn"]
    boto3.client("ssm").put_parameter(Name="/cobra/app-url", Value=FRONTEND_URL, Type="String")
    secret = {
        "googleClientId": os.environ.get("GOOGLE_CLIENT_ID", ""),
        "googleClientSecret": os.environ.get("GOOGLE_CLIENT_SECRET", ""),
        "sessionSecret": os.environ.get("SESSION_SECRET") or os.urandom(32).hex(),
    }
    boto3.client("secretsmanager").create_secret(Name="cobra", SecretString=json.dumps(secret))


class LocalGateway(BaseHTTPRequestHandler):
    def handle_request(self) -> None:
        url = urlsplit(self.path)
        length = int(self.headers.get("content-length") or 0)
        cookies = self.headers.get("cookie")
        event: dict[str, Any] = {
            "rawPath": url.path,
            "queryStringParameters": dict(parse_qsl(url.query)),
            "headers": {name.lower(): value for name, value in self.headers.items()},
            "cookies": cookies.split("; ") if cookies else [],
            "requestContext": {"http": {"method": self.command}},
            "body": base64.b64encode(self.rfile.read(length)).decode(),
            "isBase64Encoded": True,
        }
        name = url.path.removeprefix("/api/").partition("/")[0]
        if name not in FUNCTIONS:
            self.send_error(404)
            return
        self.reply(importlib.import_module(f"functions.{name}").handler(event, None))

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = handle_request

    def reply(self, result: dict[str, Any]) -> None:
        body = result.get("body", "")
        content = base64.b64decode(body) if result.get("isBase64Encoded") else body.encode()
        self.send_response(result["statusCode"])
        for name, value in result["headers"].items():
            self.send_header(name, value)
        for cookie in result["cookies"]:
            self.send_header("set-cookie", cookie)
        if result["statusCode"] != 204:
            self.send_header("content-length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    mock_aws().start()
    prepare_aws()
    print(f"API local en http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), LocalGateway).serve_forever()
