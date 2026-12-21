# The role deploy.yml takes to publish, with GitHub's OIDC token and no key:
# only a run on the repository's main branch gets it, and it may only upload
# the site, throw the edge's copies out and put the function's code in
# (scripts/deploy_aws.sh). It cannot read a secret setting or change what
# these files declare.

locals {
  github = "token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.existing_oidc ? 0 : 1
  url            = "https://${local.github}"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "github" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [var.existing_oidc ? "arn:aws:iam::${local.account}:oidc-provider/${local.github}" : aws_iam_openid_connect_provider.github[0].arn]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.github}:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.github}:sub"
      values   = ["${var.github_subject}:ref:refs/heads/main"]
    }
  }
}

data "aws_iam_policy_document" "deploy" {
  statement {
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.site.arn]
  }
  statement {
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]
  }
  statement {
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = [aws_cloudfront_distribution.edge.arn]
  }
  statement {
    actions   = ["lambda:UpdateFunctionCode", "lambda:GetFunction", "lambda:GetFunctionConfiguration"]
    resources = [aws_lambda_function.web.arn]
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "stc-github-main"
  permissions_boundary = local.boundary
  assume_role_policy   = data.aws_iam_policy_document.github.json
}

resource "aws_iam_role_policy" "deploy" {
  name   = "publish"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
