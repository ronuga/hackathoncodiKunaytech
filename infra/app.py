import os

from aws_cdk import App, Environment

from cobra_stack import CobraStack

app = App()
CobraStack(
    app,
    "CobraHackathon",
    description="Cobra: cobros CoDi con Pey",
    alert_email=app.node.try_get_context("alertEmail"),
    env=Environment(
        account=os.environ.get("CDK_DEFAULT_ACCOUNT"),
        region=os.environ.get("CDK_DEFAULT_REGION", "us-east-1"),
    ),
)
app.synth()
