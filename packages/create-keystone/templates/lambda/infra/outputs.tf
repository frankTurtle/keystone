output "mcp_url" {
  description = "Point your MCP client here."
  value       = "${trimsuffix(aws_lambda_function_url.mcp.function_url, "/")}/mcp"
}
