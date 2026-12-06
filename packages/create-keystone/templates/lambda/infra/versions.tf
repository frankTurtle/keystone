terraform {
  required_version = ">= 1.6"
  required_providers {
    # aws 5.90+ is needed for aws_lambda_permission.invoked_via_function_url.
    aws     = { source = "hashicorp/aws", version = "~> 5.90" }
    archive = { source = "hashicorp/archive", version = "~> 2.4" }
  }
}

provider "aws" {
  region  = var.region
  profile = var.aws_profile
}
