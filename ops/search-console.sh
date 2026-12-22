#!/usr/bin/env bash
# Lets seo.yml read this site's Google searches, read-only and with no key
# stored. Once, by the owner, in the browser: open https://shell.cloud.google.com
# with the Google account that owns the Search Console property, paste this
# file and press Enter. Google charges nothing for the Search Console API.
#
# It makes a project of its own, an account that can do nothing in it, and the
# trust that lets only this repository's main branch act as that account. Undo
# it all with `gcloud projects delete <the project it prints>`.
(
set -euo pipefail
repo="pugarte7/spanish-top-tech-companies"
project="stc-search-$(date +%s)"
gcloud projects create "$project" --name="STC search report"
gcloud services enable searchconsole.googleapis.com iam.googleapis.com iamcredentials.googleapis.com \
  sts.googleapis.com --project="$project"
gcloud iam service-accounts create search-report --project="$project" --display-name="Search report"
gcloud iam workload-identity-pools create github --project="$project" --location=global
gcloud iam workload-identity-pools providers create-oidc actions --project="$project" --location=global \
  --workload-identity-pool=github --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository == '$repo' && assertion.ref == 'refs/heads/main'"
pool="$(gcloud iam workload-identity-pools describe github --project="$project" --location=global --format='value(name)')"
account="search-report@$project.iam.gserviceaccount.com"
gcloud iam service-accounts add-iam-policy-binding "$account" --project="$project" \
  --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/$pool/attribute.repository/$repo" > /dev/null
cat <<END

Project: $project. Two things left, both in the browser:

1. https://search.google.com/search-console/users?resource_id=sc-domain:spanishtoptechcompanies.com
   Add user, with permission Restricted:
   $account

2. https://github.com/$repo/settings/variables/actions
   GOOGLE_ACCOUNT    $account
   GOOGLE_PROVIDER   $pool/providers/actions
END
)
