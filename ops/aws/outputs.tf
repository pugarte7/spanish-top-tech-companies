output "cert_records" {
  description = "The CNAME records the site's DNS needs so ACM issues the certificate (name -> value)."
  value       = { for o in aws_acm_certificate.edge.domain_validation_options : o.resource_record_name => o.resource_record_value }
}

output "edge_domain" {
  description = "Where the site's DNS points: the bare name as an ALIAS, www as a CNAME. Also where the site answers before that."
  value       = aws_cloudfront_distribution.edge.domain_name
}

output "nameservers" {
  description = "With zone = true, the nameservers the domain's registrar is given."
  value       = one(aws_route53_zone.site[*].name_servers)
}

output "edge_id" {
  description = "The distribution's id: repository secret AWS_DISTRIBUTION."
  value       = aws_cloudfront_distribution.edge.id
}

output "site_bucket" {
  description = "The bucket a deploy uploads _site/ to: repository secret AWS_SITE_BUCKET."
  value       = aws_s3_bucket.site.bucket
}

output "function_name" {
  description = "The function a deploy puts the code in."
  value       = aws_lambda_function.web.function_name
}

output "deploy_role" {
  description = "The role deploy.yml takes: repository secret AWS_DEPLOY_ROLE."
  value       = aws_iam_role.deploy.arn
}
