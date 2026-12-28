# The site and the MCP server on AWS, in Spain (eu-south-2): what Vercel did
# until 2026-12, declared here. Nothing of the account is written in these
# files: its number comes from whoever applies them.
#
# Files:
#   variables.tf       what the owner sets (terraform.tfvars, kept out of git)
#   site.tf            the bucket _site/ is uploaded to, read only by the distribution
#   function.tf        the function that answers /mcp and the rest of api/ (handler.mjs), its store and its secret settings
#   crawl.tf           the day's crawl, started on time (crawl.mjs), and GitHub's token for it
#   edge.tf            CloudFront before both, the certificate, the optional firewall
#   viewer-request.js  the redirects and rewrites, run at the edge
#   ingest-request.js  /ingest, the page's way to PostHog
#   deploy.tf          the role GitHub Actions takes to publish (deploy.yml, scripts/deploy_aws.sh)
#   dns.tf             the DNS zone, where the domain's nameservers are Route 53's
#   outputs.tf         what the next steps need
#
# The state is in the account's own private bucket, under this project's key:
#   terraform init -backend-config="bucket=STATE_BUCKET" -backend-config="key=stc/terraform.tfstate" \
#     -backend-config="region=eu-south-2" -backend-config="use_lockfile=true"
# For checks without an account: terraform init -backend=false && terraform validate.
#
# In order:
#   1. apply. Everything is made and the distribution answers at its own
#      cloudfront.net name (output edge_domain). The certificate is asked for.
#   2. The DNS gets a CAA record that lets Amazon issue (0 issue "amazon.com")
#      and the CNAMEs of output cert_records. ACM then issues the certificate.
#   3. The owner puts the secret settings in (function.tf, crawl.tf) and a deploy
#      uploads the site and the function. Check it at the cloudfront.net name.
#   4. live = true and apply: the distribution takes the site's names.
#   5. The DNS: the bare name as an ALIAS and www as a CNAME to edge_domain.
#      Back to where it was: remove those two records.
#   6. To keep the DNS here as well: zone = true, txt with what the old zone
#      had, apply, compare the two zones' answers, then give the registrar
#      output nameservers. The old zone keeps its records for some days:
#      resolvers hold the old nameservers up to two. With the zone here,
#      steps 2 and 5 are its own records.

terraform {
  required_version = ">= 1.11" # write-only arguments: no secret value enters the state
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.0"
    }
  }
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "stc" }
  }
}

data "aws_caller_identity" "this" {}

locals {
  account = data.aws_caller_identity.this.account_id
  # Where the account puts a permissions boundary on every role, these carry it
  # too, or an administrator held to that rule could not change them.
  boundary = var.boundary == "" ? null : "arn:aws:iam::${local.account}:policy/${var.boundary}"
  www_host = "www.${var.site_host}"
  # CloudFront reads certificates and firewalls only from us-east-1.
  global_region = "us-east-1"
}
