data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = "${path.module}/../dist-lambda"
  output_path = "${path.module}/.build/lambda.zip"
}

resource "aws_cloudwatch_log_group" "mcp" {
  name              = "/aws/lambda/${var.name}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "mcp" {
  name               = var.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

# Least privilege: the function may only write its own log group.
data "aws_iam_policy_document" "logs" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.mcp.arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  name   = "logs"
  role   = aws_iam_role.mcp.id
  policy = data.aws_iam_policy_document.logs.json
}

resource "aws_lambda_function" "mcp" {
  function_name    = var.name
  role             = aws_iam_role.mcp.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "lambda.handler"
  filename         = data.archive_file.bundle.output_path
  source_code_hash = data.archive_file.bundle.output_base64sha256
  memory_size      = 512
  timeout          = 10

  environment {
    variables = {
      AUTH_PROVIDER       = var.auth_provider
      API_KEYS            = var.api_keys
      API_KEYS_JSON       = var.api_keys_json
      OIDC_ISSUER         = local.oidc_issuer
      OIDC_AUDIENCE       = local.oidc_audience
      OIDC_JWKS_URI       = local.oidc_jwks_uri
      ALLOWED_ORIGINS     = var.allowed_origins
      OIDC_AUDIENCE_CLAIM = var.create_cognito ? "client_id" : "aud"
      AUDIT_POLICY        = var.audit_policy
    }
  }

  depends_on = [aws_cloudwatch_log_group.mcp, aws_iam_role_policy.logs]
}

# AWS requires both statements for a public (NONE) Function URL; without them every call is a 403
# before our code runs.
resource "aws_lambda_permission" "url" {
  statement_id           = "FunctionURLAllowPublicAccess"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.mcp.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "invoke" {
  statement_id             = "FunctionURLInvokeAllowPublicAccess"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.mcp.function_name
  principal                = "*"
  invoked_via_function_url = true
}

# Authentication happens inside the function (api key or OIDC), so the URL itself is open.
resource "aws_lambda_function_url" "mcp" {
  function_name      = aws_lambda_function.mcp.function_name
  authorization_type = "NONE"

  # So the URL is never live without its permissions.
  depends_on = [aws_lambda_permission.url, aws_lambda_permission.invoke]
}

resource "aws_budgets_budget" "monthly" {
  count        = var.budget_email == "" ? 0 : 1
  name         = "${var.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
}
