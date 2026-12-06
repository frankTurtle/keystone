# Optional: a Cognito user pool for testing the OIDC path with machine-to-machine tokens.
# Enable with create_cognito = true. Costs money while it exists (an app-client fee plus per-token
# charges; check current Cognito pricing), so destroy it when you are done testing.

data "aws_caller_identity" "current" {}

resource "aws_cognito_user_pool" "mcp" {
  count = var.create_cognito ? 1 : 0
  name  = var.name
}

resource "aws_cognito_resource_server" "mcp" {
  count        = var.create_cognito ? 1 : 0
  identifier   = var.name
  name         = var.name
  user_pool_id = aws_cognito_user_pool.mcp[0].id

  scope {
    scope_name        = "invoke"
    scope_description = "Call the MCP server"
  }
}

resource "aws_cognito_user_pool_client" "mcp" {
  count        = var.create_cognito ? 1 : 0
  name         = var.name
  user_pool_id = aws_cognito_user_pool.mcp[0].id

  generate_secret                      = true
  allowed_oauth_flows                  = ["client_credentials"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = aws_cognito_resource_server.mcp[0].scope_identifiers
  supported_identity_providers         = ["COGNITO"]

  depends_on = [aws_cognito_resource_server.mcp]
}

resource "aws_cognito_user_pool_domain" "mcp" {
  count        = var.create_cognito ? 1 : 0
  domain       = "${var.name}-${data.aws_caller_identity.current.account_id}"
  user_pool_id = aws_cognito_user_pool.mcp[0].id
}

locals {
  oidc_issuer   = var.create_cognito ? "https://${aws_cognito_user_pool.mcp[0].endpoint}" : var.oidc_issuer
  oidc_audience = var.create_cognito ? aws_cognito_user_pool_client.mcp[0].id : var.oidc_audience
  oidc_jwks_uri = var.create_cognito ? "${local.oidc_issuer}/.well-known/jwks.json" : var.oidc_jwks_uri
}

output "cognito_token_url" {
  value = var.create_cognito ? "https://${aws_cognito_user_pool_domain.mcp[0].domain}.auth.${var.region}.amazoncognito.com/oauth2/token" : null
}

output "cognito_client_id" {
  value = var.create_cognito ? aws_cognito_user_pool_client.mcp[0].id : null
}

output "cognito_client_secret" {
  value     = var.create_cognito ? aws_cognito_user_pool_client.mcp[0].client_secret : null
  sensitive = true
}

output "cognito_scope" {
  value = var.create_cognito ? aws_cognito_resource_server.mcp[0].scope_identifiers[0] : null
}
