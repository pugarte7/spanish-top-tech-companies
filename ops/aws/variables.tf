variable "region" {
  description = "Where the bucket, the function and its store are."
  type        = string
  default     = "eu-south-2"
}

variable "site_host" {
  description = "The site's bare name. www goes to it."
  type        = string
  default     = "spanishtoptechcompanies.com"
}

variable "live" {
  description = "true: the distribution answers the site's name and www with the certificate, which must be issued. false: only its own cloudfront.net name."
  type        = bool
  default     = false
}

variable "zone" {
  description = "true: the site's DNS zone is here too, in Route 53 (0,50 $ a month), with every record the site needs. The registrar is then given output nameservers. false: the DNS is kept elsewhere."
  type        = bool
  default     = false
}

variable "txt" {
  description = "With zone = true, the bare name's TXT records, such as the one a search console checks ownership by."
  type        = list(string)
  default     = []
}

variable "waf" {
  description = "true: AWS WAF before the distribution with a rate limit on the MCP (about 7 $ a month: 5 the firewall, 1 the rule, 0,60 a million requests). Off: a request to the function costs under a dollar a million, so the limit costs more than what it stops. For when one address hammers the MCP."
  type        = bool
  default     = false
}

variable "mcp_rate_limit" {
  description = "POSTs to the MCP one address may make in five minutes before the firewall answers 429."
  type        = number
  default     = 120
}

variable "boundary" {
  description = "The name of the permissions boundary every role in the account carries, if it has one. Empty: none."
  type        = string
  default     = ""
}

variable "github_subject" {
  description = "The repository whose main branch may publish, as GitHub's token names it: the sub_claim_prefix of `gh api repos/OWNER/NAME/actions/oidc/customization/sub`. With ids, so a repository that takes the name later is not it."
  type        = string
  default     = "repo:pugarte7@99680272/spanish-top-tech-companies@1346634537"
}

variable "existing_oidc" {
  description = "true: the account already has GitHub's OIDC provider (aws iam list-open-id-connect-providers), made by another project."
  type        = bool
  default     = false
}

variable "runtime" {
  description = "The function's Node.js runtime."
  type        = string
  default     = "nodejs24.x"
}

variable "memory_mb" {
  description = "The function's memory. Its share of a processor grows with it, up to a whole one at 1769, and the job index is parsed on a cold start: the first job search of an instance took 3,6 s at 1024 and 2,1 s at 1769."
  type        = number
  default     = 1769
}

variable "max_concurrency" {
  description = "The most copies of the function that run at once, which bounds what a flood can cost. -1: the account's own limit, which is 10 until AWS raises it and leaves no room to reserve any."
  type        = number
  default     = -1
}

variable "stream" {
  description = "true: the function streams its reply, so what it sends PostHog afterwards does not hold the answer back. false where the region has no response streaming."
  type        = bool
  default     = true
}

variable "activity_mode" {
  description = "MCP_ACTIVITY_MODE: empty (off), observe or enforce (docs/CONTEXT.md, MCP activity and costs)."
  type        = string
  default     = ""
  validation {
    condition     = contains(["", "observe", "enforce"], var.activity_mode)
    error_message = "activity_mode is empty, observe or enforce."
  }
}

variable "enforce_after" {
  description = "MCP_ENFORCE_AFTER: the UTC ISO time from which enforce pauses clients."
  type        = string
  default     = ""
}

variable "calls_snapshot" {
  description = "MCP_CALLS_SNAPSHOT: a count of calls for an instance that starts while PostHog and the store are out of reach, as {\"calls\": N, \"at\": Unix milliseconds}. Empty: none."
  type        = string
  default     = ""
}

variable "log_days" {
  description = "Days the function's log is kept. It holds errors and each call's duration, no address."
  type        = number
  default     = 30
}
