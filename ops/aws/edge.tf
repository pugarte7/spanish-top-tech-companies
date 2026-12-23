# CloudFront before the bucket and the function: the site's one door.
#
#   /mcp, /star, /api/*   the function, asked every time unless its answer says
#                         how long to keep it (/api/calls and /api/stars do)
#   /api/v1/* and the rest  the bucket, kept a day at the edge and thrown out by
#                         each deploy's invalidation; what the bucket has no
#                         file for goes to the function, which redirects a
#                         company page that is gone and answers 404 otherwise
#   /ingest/*             PostHog in the EU
#
# The readers' browsers are told to ask again each time (the files' own
# Cache-Control, set at upload), so a deploy shows at once. Nothing is logged
# at CloudFront.
#
# No custom error page: it would also replace the MCP's own 404 and 403
# answers, which carry JSON an agent reads.

resource "aws_acm_certificate" "edge" {
  region                    = local.global_region
  domain_name               = var.site_host
  subject_alternative_names = [local.www_host]
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudfront_function" "viewer" {
  name    = "stc-viewer-request"
  runtime = "cloudfront-js-2.0"
  comment = "www, exploit probes, redirects and index.html"
  publish = true
  code    = replace(file("${path.module}/viewer-request.js"), "$${site_host}", var.site_host)
}

resource "aws_cloudfront_function" "ingest" {
  name    = "stc-ingest-request"
  runtime = "cloudfront-js-2.0"
  comment = "/ingest to PostHog's paths"
  publish = true
  code    = file("${path.module}/ingest-request.js")
}

# The bucket's files: a day, whatever the file says to browsers. Query strings
# are left out of the key, so a campaign's ?utm_ is the same page.
resource "aws_cloudfront_cache_policy" "site" {
  name        = "stc-site"
  min_ttl     = 86400
  default_ttl = 86400
  max_ttl     = 86400
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# The function's answers: only as long as each one says (s-maxage), and not at
# all when it says nothing.
resource "aws_cloudfront_cache_policy" "function" {
  name        = "stc-function"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 31536000
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# What the function reads of a request. Never Host: a function URL answers
# only to its own name. Ten headers is CloudFront's limit for a policy.
resource "aws_cloudfront_origin_request_policy" "function" {
  name = "stc-function"
  cookies_config {
    cookie_behavior = "none"
  }
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = [
        "CloudFront-Viewer-Country", "Content-Type", "Mcp-Method", "Mcp-Name", "Mcp-Protocol-Version",
        "Mcp-Session-Id", "User-Agent", "X-Anthropic-Client", "X-Stc-Edge", "X-Stc-Internal",
      ]
    }
  }
  query_strings_config {
    query_string_behavior = "all"
  }
}

data "aws_cloudfront_cache_policy" "none" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_origin_request_policy" "all_but_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# The JSON and the pages are for anyone to read from any page. Two years of
# HTTPS only, as before. No other site may put a page in a frame, where a click
# could be stolen. The policy names no script source: the pages have inline
# scripts and PostHog's. /swipe/ sends no referrer, by its own meta tag.
resource "aws_cloudfront_response_headers_policy" "site" {
  name = "stc-site"
  cors_config {
    access_control_allow_credentials = false
    origin_override                  = true
    access_control_allow_origins {
      items = ["*"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD"]
    }
    access_control_allow_headers {
      items = ["*"]
    }
  }
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      override                   = true
    }
    content_type_options {
      override = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    content_security_policy {
      content_security_policy = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'"
      override                = true
    }
  }
}

# The function writes its own CORS headers, and /mcp its own content policy.
resource "aws_cloudfront_response_headers_policy" "function" {
  name = "stc-function"
  security_headers_config {
    content_type_options {
      override = true
    }
    strict_transport_security {
      access_control_max_age_sec = 63072000
      override                   = true
    }
  }
}

locals {
  function_paths = ["/mcp", "/mcp/", "/star", "/star/*", "/api/*"]
  all_methods    = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
}

resource "aws_cloudfront_distribution" "edge" {
  enabled         = true
  comment         = var.site_host
  aliases         = var.live ? [var.site_host, local.www_host] : []
  is_ipv6_enabled = true
  http_version    = "http2and3"
  price_class     = "PriceClass_All" # agents call from everywhere
  web_acl_id      = var.waf ? aws_wafv2_web_acl.edge[0].arn : null

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  origin {
    origin_id   = "function"
    domain_name = trimsuffix(trimprefix(aws_lambda_function_url.web.function_url, "https://"), "/")
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 60
    }
    custom_header {
      name  = "x-origin-secret"
      value = random_password.origin.result
    }
  }

  origin {
    origin_id   = "posthog"
    domain_name = "eu.i.posthog.com"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  origin {
    origin_id   = "posthog-assets"
    domain_name = "eu-assets.i.posthog.com"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # The bucket first; the function for what it has no file for.
  origin_group {
    origin_id = "site-or-function"
    failover_criteria {
      status_codes = [403, 404]
    }
    member {
      origin_id = "site"
    }
    member {
      origin_id = "function"
    }
  }

  dynamic "ordered_cache_behavior" {
    for_each = slice(local.function_paths, 0, 4)
    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = "function"
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = local.all_methods
      cached_methods             = ["GET", "HEAD"]
      cache_policy_id            = aws_cloudfront_cache_policy.function.id
      origin_request_policy_id   = aws_cloudfront_origin_request_policy.function.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.function.id
      compress                   = true
      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.viewer.arn
      }
    }
  }

  # Before /api/*: the published JSON is files.
  ordered_cache_behavior {
    path_pattern               = "/api/v1/*"
    target_origin_id           = "site-or-function"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.site.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id
    compress                   = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = local.function_paths[4]
    target_origin_id           = "function"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = local.all_methods
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.function.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.function.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.function.id
    compress                   = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer.arn
    }
  }

  # posthog-js itself, which changes with its releases, then the events.
  dynamic "ordered_cache_behavior" {
    for_each = ["/ingest/static/*", "/ingest/array/*"]
    content {
      path_pattern           = ordered_cache_behavior.value
      target_origin_id       = "posthog-assets"
      viewer_protocol_policy = "redirect-to-https"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
      compress               = true
      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.ingest.arn
      }
    }
  }

  ordered_cache_behavior {
    path_pattern             = "/ingest/*"
    target_origin_id         = "posthog"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = local.all_methods
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.none.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_but_host.id
    compress                 = false
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.ingest.arn
    }
  }

  default_cache_behavior {
    target_origin_id           = "site-or-function"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.site.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id
    compress                   = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = !var.live
    acm_certificate_arn            = var.live ? aws_acm_certificate.edge.arn : null
    ssl_support_method             = var.live ? "sni-only" : null
    minimum_protocol_version       = var.live ? "TLSv1.2_2021" : "TLSv1"
  }
}

# The firewall, off unless var.waf: one rule, a rate limit on the MCP. An
# address over it gets 429 until its count of the last five minutes is under
# the limit again. Nothing is sampled or logged, so no address is kept.
resource "aws_wafv2_web_acl" "edge" {
  count  = var.waf ? 1 : 0
  region = local.global_region
  name   = "stc-edge"
  scope  = "CLOUDFRONT"

  default_action {
    allow {}
  }

  rule {
    name     = "mcp-rate"
    priority = 1
    action {
      block {
        custom_response {
          response_code = 429
          response_header {
            name  = "Retry-After"
            value = "300"
          }
        }
      }
    }
    statement {
      rate_based_statement {
        limit                 = var.mcp_rate_limit
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
        scope_down_statement {
          and_statement {
            statement {
              byte_match_statement {
                positional_constraint = "EXACTLY"
                search_string         = "POST"
                field_to_match {
                  method {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
            statement {
              regex_match_statement {
                regex_string = "^/(api/)?mcp/?$"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "stc-mcp-rate"
      sampled_requests_enabled   = false
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "stc-edge"
    sampled_requests_enabled   = false
  }
}
