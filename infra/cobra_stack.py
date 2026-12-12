from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigateway
from aws_cdk import aws_budgets as budgets
from aws_cdk import aws_cloudfront as cloudfront
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_kms as kms
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3_deployment
from aws_cdk import aws_secretsmanager as secretsmanager
from aws_cdk import aws_ssm as ssm
from aws_cdk.aws_apigatewayv2_integrations import HttpLambdaIntegration
from constructs import Construct

ROOT = Path(__file__).resolve().parent.parent
APP_URL_PARAMETER = "/cobra-hackathon/app-url"
USER_INDEX = "por-usuario"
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
USES_TABLE = set(FUNCTIONS) - {"auth", "health"}
USES_PEY_KEY = {"charges", "pey"}
BEDROCK_MODEL_ID = "us.amazon.nova-2-lite-v1:0"
SPA_ROUTES = """
function handler(event) {
  var request = event.request;
  if (!request.uri.includes('.')) request.uri = '/index.html';
  return request;
}
"""


class CobraStack(Stack):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        alert_email: str | None = None,
        monthly_budget: int = 10,
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        self.table = self._create_table()
        self.pey_key = kms.Key(
            self,
            "PeyKey",
            description="Cifra las llaves de Pey de cada usuario",
            enable_key_rotation=True,
            removal_policy=RemovalPolicy.DESTROY,
        )
        self.secret = secretsmanager.Secret(
            self,
            "AppSecret",
            description="Google y sesiones de Cobra",
            generate_secret_string=secretsmanager.SecretStringGenerator(
                secret_string_template='{"googleClientId":"","googleClientSecret":""}',
                generate_string_key="sessionSecret",
                password_length=64,
                exclude_punctuation=True,
            ),
            removal_policy=RemovalPolicy.DESTROY,
        )
        code = lambda_.Code.from_asset(
            str(ROOT / "api"),
            exclude=["*", "!cobra", "!cobra/*.py", "!functions", "!functions/*.py"],
        )
        api = self._create_api(code)
        distribution = self._create_site(api)
        app_url = f"https://{distribution.distribution_domain_name}"
        ssm.StringParameter(
            self, "AppUrl", parameter_name=APP_URL_PARAMETER, string_value=app_url
        )
        if alert_email:
            self._create_budget(alert_email, monthly_budget)

        CfnOutput(self, "Url", value=app_url)
        CfnOutput(self, "GoogleCallback", value=f"{app_url}/api/auth/google/callback")
        CfnOutput(self, "SecretName", value=self.secret.secret_name)

    def _create_table(self) -> dynamodb.Table:
        table = dynamodb.Table(
            self,
            "Table",
            partition_key=dynamodb.Attribute(
                name="pk", type=dynamodb.AttributeType.STRING
            ),
            sort_key=dynamodb.Attribute(name="sk", type=dynamodb.AttributeType.STRING),
            billing_mode=dynamodb.BillingMode.PAY_PER_REQUEST,
            removal_policy=RemovalPolicy.DESTROY,
        )
        table.add_global_secondary_index(
            index_name=USER_INDEX,
            partition_key=dynamodb.Attribute(
                name="user_pk", type=dynamodb.AttributeType.STRING
            ),
            sort_key=dynamodb.Attribute(
                name="user_sk", type=dynamodb.AttributeType.STRING
            ),
        )
        return table

    def _create_api(self, code: lambda_.Code) -> apigateway.HttpApi:
        api = apigateway.HttpApi(self, "Api", api_name="cobra-hackathon")
        for name in FUNCTIONS:
            integration = HttpLambdaIntegration(
                f"{name}-integration", self._function(name, code)
            )
            for path in (f"/api/{name}", f"/api/{name}/{{proxy+}}"):
                api.add_routes(path=path, integration=integration)

        stage = api.default_stage.node.default_child
        stage.default_route_settings = apigateway.CfnStage.RouteSettingsProperty(
            throttling_burst_limit=100, throttling_rate_limit=50
        )
        return api

    def _function(self, name: str, code: lambda_.Code) -> lambda_.Function:
        function = lambda_.Function(
            self,
            f"{name.capitalize()}Function",
            description=f"API de Cobra: {name}",
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            code=code,
            handler=f"functions.{name}.handler",
            memory_size=512,
            timeout=Duration.seconds(25),
            environment={
                "TABLE_NAME": self.table.table_name,
                "PEY_KEY_ID": self.pey_key.key_arn,
                "APP_SECRET": self.secret.secret_arn,
                "APP_URL_PARAMETER": APP_URL_PARAMETER,
            },
            log_group=logs.LogGroup(
                self,
                f"{name.capitalize()}Logs",
                retention=logs.RetentionDays.TWO_WEEKS,
                removal_policy=RemovalPolicy.DESTROY,
            ),
        )
        self.secret.grant_read(function)
        function.add_to_role_policy(
            iam.PolicyStatement(
                actions=["ssm:GetParameter"],
                resources=[
                    self.format_arn(
                        service="ssm",
                        resource="parameter",
                        resource_name=APP_URL_PARAMETER[1:],
                    )
                ],
            )
        )
        if name in USES_TABLE:
            self.table.grant_read_write_data(function)
        if name in USES_PEY_KEY:
            self.pey_key.grant_encrypt_decrypt(function)
        if name == "assistant":
            self._grant_ai(function)
        return function

    def _grant_ai(self, function: lambda_.Function) -> None:
        function.add_environment("BEDROCK_MODEL_ID", BEDROCK_MODEL_ID)
        function.add_to_role_policy(
            iam.PolicyStatement(
                actions=["bedrock:InvokeModel"],
                resources=[
                    "arn:aws:bedrock:*::foundation-model/*",
                    self.format_arn(
                        service="bedrock", resource="inference-profile", resource_name="*"
                    ),
                ],
            )
        )
        function.add_to_role_policy(
            iam.PolicyStatement(actions=["polly:SynthesizeSpeech"], resources=["*"])
        )

    def _create_site(self, api: apigateway.HttpApi) -> cloudfront.Distribution:
        bucket = s3.Bucket(
            self,
            "Site",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            enforce_ssl=True,
            removal_policy=RemovalPolicy.DESTROY,
        )
        spa_routes = cloudfront.Function(
            self,
            "SpaRoutes",
            code=cloudfront.FunctionCode.from_inline(SPA_ROUTES),
            runtime=cloudfront.FunctionRuntime.JS_2_0,
        )
        api_origin = origins.HttpOrigin(
            f"{api.api_id}.execute-api.{self.region}.{self.url_suffix}"
        )
        distribution = cloudfront.Distribution(
            self,
            "Distribution",
            comment="Cobra hackathon",
            default_root_object="index.html",
            default_behavior=cloudfront.BehaviorOptions(
                origin=origins.S3BucketOrigin.with_origin_access_control(bucket),
                viewer_protocol_policy=cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                response_headers_policy=cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
                function_associations=[
                    cloudfront.FunctionAssociation(
                        function=spa_routes,
                        event_type=cloudfront.FunctionEventType.VIEWER_REQUEST,
                    )
                ],
            ),
            additional_behaviors={
                "/api/*": cloudfront.BehaviorOptions(
                    origin=api_origin,
                    viewer_protocol_policy=cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
                    allowed_methods=cloudfront.AllowedMethods.ALLOW_ALL,
                    cache_policy=cloudfront.CachePolicy.CACHING_DISABLED,
                    origin_request_policy=(
                        cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER
                    ),
                    response_headers_policy=cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
                ),
            },
        )
        s3_deployment.BucketDeployment(
            self,
            "SiteFiles",
            sources=[
                s3_deployment.Source.asset(str(ROOT / "dist" / "cobra" / "browser"))
            ],
            destination_bucket=bucket,
            distribution=distribution,
            distribution_paths=["/*"],
            cache_control=[s3_deployment.CacheControl.no_cache()],
            retain_on_delete=False,
        )
        return distribution

    def _create_budget(self, email: str, limit: int) -> None:
        subscriber = budgets.CfnBudget.SubscriberProperty(
            address=email, subscription_type="EMAIL"
        )
        budgets.CfnBudget(
            self,
            "Budget",
            budget=budgets.CfnBudget.BudgetDataProperty(
                budget_type="COST",
                time_unit="MONTHLY",
                budget_limit=budgets.CfnBudget.SpendProperty(amount=limit, unit="USD"),
            ),
            notifications_with_subscribers=[
                budgets.CfnBudget.NotificationWithSubscribersProperty(
                    notification=budgets.CfnBudget.NotificationProperty(
                        comparison_operator="GREATER_THAN",
                        notification_type="ACTUAL",
                        threshold=threshold,
                    ),
                    subscribers=[subscriber],
                )
                for threshold in (50, 100)
            ],
        )
