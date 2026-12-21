# The site's DNS zone, for when the domain's nameservers are Route 53's
# (output nameservers, given to the registrar). With zone = false the DNS is
# kept elsewhere and needs the records main.tf lists.
#
# No wildcard: a name the site does not use does not exist. One CAA record:
# Amazon alone issues certificates for these names.

resource "aws_route53_zone" "site" {
  count = var.zone ? 1 : 0
  name  = var.site_host
}

locals {
  zone_id = one(aws_route53_zone.site[*].zone_id)
  # The bare name and www, over IPv4 and IPv6.
  addresses = var.zone ? { for p in setproduct([var.site_host, local.www_host], ["A", "AAAA"]) : "${p[0]} ${p[1]}" => p } : {}
}

resource "aws_route53_record" "site" {
  for_each = local.addresses
  zone_id  = local.zone_id
  name     = each.value[0]
  type     = each.value[1]
  alias {
    name                   = aws_cloudfront_distribution.edge.domain_name
    zone_id                = aws_cloudfront_distribution.edge.hosted_zone_id
    evaluate_target_health = false
  }
}

# ACM renews the certificate only while these answer.
resource "aws_route53_record" "cert" {
  for_each        = var.zone ? { for o in aws_acm_certificate.edge.domain_validation_options : o.domain_name => o } : {}
  zone_id         = local.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  ttl             = 300
  records         = [each.value.resource_record_value]
  allow_overwrite = true
}

resource "aws_route53_record" "caa" {
  count   = var.zone ? 1 : 0
  zone_id = local.zone_id
  name    = var.site_host
  type    = "CAA"
  ttl     = 3600
  records = ["0 issue \"amazon.com\""]
}

resource "aws_route53_record" "txt" {
  count   = var.zone && length(var.txt) > 0 ? 1 : 0
  zone_id = local.zone_id
  name    = var.site_host
  type    = "TXT"
  ttl     = 3600
  records = var.txt
}
