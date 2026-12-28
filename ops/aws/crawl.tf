# The day's crawl, on time: a schedule calls a small function (crawl.mjs) that
# starts deploy.yml on GitHub. Its code is these files', so a change to it goes
# out with an apply, not with a deploy.
#
# GitHub's token is a parameter made with the placeholder "unset" and never in
# the state, as those of function.tf. It is a fine-grained one for this
# repository alone, with Actions read and write, and it expires: GitHub writes
# to its owner before. Until it is there each start fails and deploy.yml's own
# schedule crawls, later in the day.
#   aws ssm put-parameter --overwrite --type SecureString --name /stc/github-dispatch-token --value file:///dev/stdin

locals {
  crawl_name = "stc-crawl"
}

resource "aws_ssm_parameter" "dispatch" {
  name             = "/stc/github-dispatch-token"
  type             = "SecureString"
  tier             = "Standard"
  value_wo         = "unset"
  value_wo_version = 1
}

data "archive_file" "crawl" {
  type        = "zip"
  source_file = "${path.module}/crawl.mjs"
  output_path = "${path.module}/.terraform/crawl.zip"
}

resource "aws_cloudwatch_log_group" "crawl" {
  name              = "/aws/lambda/${local.crawl_name}"
  retention_in_days = var.log_days
}

data "aws_iam_policy_document" "crawl" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.crawl.arn}:*"]
  }
  statement {
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.dispatch.arn]
  }
}

resource "aws_iam_role" "crawl" {
  name                 = local.crawl_name
  permissions_boundary = local.boundary
  assume_role_policy   = data.aws_iam_policy_document.lambda.json
}

resource "aws_iam_role_policy" "crawl" {
  name   = "run"
  role   = aws_iam_role.crawl.id
  policy = data.aws_iam_policy_document.crawl.json
}

resource "aws_lambda_function" "crawl" {
  function_name    = local.crawl_name
  role             = aws_iam_role.crawl.arn
  runtime          = var.runtime
  architectures    = ["arm64"]
  handler          = "crawl.handler"
  memory_size      = 128
  timeout          = 30
  filename         = data.archive_file.crawl.output_path
  source_code_hash = data.archive_file.crawl.output_base64sha256
  environment {
    variables = { TOKEN_PARAMETER = aws_ssm_parameter.dispatch.name }
  }
  depends_on = [aws_cloudwatch_log_group.crawl, aws_iam_role_policy.crawl]
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
  }
}

data "aws_iam_policy_document" "start_crawl" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.crawl.arn]
  }
}

resource "aws_iam_role" "scheduler" {
  name                 = "stc-scheduler"
  permissions_boundary = local.boundary
  assume_role_policy   = data.aws_iam_policy_document.scheduler.json
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "start"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.start_crawl.json
}

resource "aws_scheduler_schedule" "crawl" {
  name                         = local.crawl_name
  schedule_expression          = "cron(17 5 * * ? *)"
  schedule_expression_timezone = "Europe/Madrid"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_lambda_function.crawl.arn
    role_arn = aws_iam_role.scheduler.arn
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}
