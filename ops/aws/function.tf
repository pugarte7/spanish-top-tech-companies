# The function behind /mcp and the rest of api/ (handler.mjs), on ARM. Terraform
# makes it with a placeholder that answers 503; a deploy puts the code in
# (scripts/deploy_aws.sh) and Terraform leaves that code alone afterwards.
#
# It is reached through its function URL, which is public: CloudFront cannot
# sign a POST's body for one, so the distribution sends a header only the two
# know and handler.mjs refuses a request without it. That value is made here
# and so is in the state. Whoever reads the state can read the distribution,
# where the same value is in plain sight.
#
# The secret settings are Systems Manager parameters, made with the placeholder
# "unset" and write-only (no value in the state); the owner puts each value in
# and the function reads them when an instance starts:
#   aws ssm put-parameter --overwrite --type SecureString --name /stc/NAME --value file:///dev/stdin
#   /stc/posthog-personal-api-key  POSTHOG_PERSONAL_API_KEY  the home page's count of calls (api/calls.js)
#   /stc/mcp-activity-secret       MCP_ACTIVITY_SECRET       the key of the activity digest (api/_activity.js)

locals {
  function_name = "stc-web"
  parameters    = toset(["posthog-personal-api-key", "mcp-activity-secret"])
}

data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.module}/.terraform/placeholder.zip"
  source {
    filename = "ops/aws/handler.mjs"
    content  = "export const handler = async () => ({ statusCode: 503, body: \"Not deployed yet\\n\" });\n"
  }
}

resource "random_password" "origin" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "p" {
  for_each         = local.parameters
  name             = "/stc/${each.value}"
  type             = "SecureString"
  tier             = "Standard"
  value_wo         = "unset"
  value_wo_version = 1
}

# What api/_runtime.js keeps between instances: the last count of calls, and
# the activity digests while that limit is on. On demand, so it costs by the
# read and the write, and each item names the second it may be deleted at.
resource "aws_dynamodb_table" "cache" {
  name         = "stc-cache"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "k"
  attribute {
    name = "k"
    type = "S"
  }
  ttl {
    attribute_name = "expires"
    enabled        = true
  }
}

resource "aws_cloudwatch_log_group" "web" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_days
}

data "aws_iam_policy_document" "lambda" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "web" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.web.arn}:*"]
  }
  statement {
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.cache.arn]
  }
  # Atomic, anonymous 4xx counters. No UpdateItem on other cache entries.
  statement {
    actions   = ["dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.cache.arn]
    condition {
      test     = "ForAllValues:StringLike"
      variable = "dynamodb:LeadingKeys"
      values   = ["http4:v1:*"]
    }
  }
  statement {
    actions   = ["ssm:GetParameters"]
    resources = [for p in aws_ssm_parameter.p : p.arn]
  }
}

resource "aws_iam_role" "web" {
  name                 = local.function_name
  permissions_boundary = local.boundary
  assume_role_policy   = data.aws_iam_policy_document.lambda.json
}

resource "aws_iam_role_policy" "web" {
  name   = "run"
  role   = aws_iam_role.web.id
  policy = data.aws_iam_policy_document.web.json
}

resource "aws_lambda_function" "web" {
  function_name = local.function_name
  role          = aws_iam_role.web.arn
  runtime       = var.runtime
  architectures = ["arm64"]
  handler       = "ops/aws/handler.handler"
  memory_size   = var.memory_mb
  timeout       = 60

  reserved_concurrent_executions = var.max_concurrency
  filename                       = data.archive_file.placeholder.output_path
  source_code_hash               = data.archive_file.placeholder.output_base64sha256
  environment {
    variables = merge({
      STC_ENV         = "production"
      STC_CACHE_TABLE = aws_dynamodb_table.cache.name
      STC_PARAMETERS  = "/stc"
      STC_STREAM      = var.stream ? "1" : "0"
      SITE_HOST       = var.site_host
      ORIGIN_SECRET   = random_password.origin.result
      },
      var.activity_mode == "" ? {} : { MCP_ACTIVITY_MODE = var.activity_mode },
      var.enforce_after == "" ? {} : { MCP_ENFORCE_AFTER = var.enforce_after },
    var.calls_snapshot == "" ? {} : { MCP_CALLS_SNAPSHOT = var.calls_snapshot })
  }
  depends_on = [aws_cloudwatch_log_group.web, aws_iam_role_policy.web]
  lifecycle {
    ignore_changes = [filename, source_code_hash] # the code is a deploy's
  }
}

resource "aws_lambda_function_url" "web" {
  function_name      = aws_lambda_function.web.function_name
  authorization_type = "NONE"
  invoke_mode        = var.stream ? "RESPONSE_STREAM" : "BUFFERED"
}

# A public function URL needs both: the right to call the URL and the right to
# invoke the function through it.
resource "aws_lambda_permission" "url" {
  statement_id           = "FunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.web.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "invoke" {
  statement_id             = "FunctionUrlInvoke"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.web.function_name
  principal                = "*"
  invoked_via_function_url = true
}
