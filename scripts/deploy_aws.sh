#!/usr/bin/env bash
# Publishes a built _site/ and the function's code to AWS (ops/aws): what
# deploy.yml runs with the role of ops/aws/deploy.tf, and what its owner can
# run by hand with their own session.
#   AWS_SITE_BUCKET=... AWS_DISTRIBUTION=... scripts/deploy_aws.sh
#
# In this order on purpose. The files first. Then the edge's copies are thrown
# out and that is waited for. The function last: new code starts its instances
# again, and each reads data.json once and keeps it, so it must find the new one.
set -euo pipefail
: "${AWS_SITE_BUCKET:?the bucket of ops/aws output site_bucket}"
: "${AWS_DISTRIBUTION:?the distribution of ops/aws output edge_id}"
function="${AWS_FUNCTION:-stc-web}"
cd "$(dirname "$0")/.."

# A build that stopped half way is not published over a working site.
for built in _site/es/index.html _site/en/index.html _site/api/v1/data.json _site/api/v1/company-cells.json api/_mcp_meta.json; do
  test -s "$built" || { echo "::error::$built is missing: not deploying"; exit 1; }
done

# CloudFront compresses nothing over 10 MB, which jobs.json is. So each file
# of /api/v1/ goes up compressed as well, and ops/aws/viewer-request.js gives
# the reader the one it takes. Anywhere else a text file that size goes out whole.
node -e '
const { readdirSync, readFileSync, writeFileSync } = require("node:fs"), zlib = require("node:zlib");
const dir = "_site/api/v1/";
for (const name of readdirSync(dir).filter(name => name.endsWith(".json"))) {
  const file = readFileSync(dir + name);
  writeFileSync(dir + name + ".br", zlib.brotliCompressSync(file, { params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: file.length } }));
  writeFileSync(dir + name + ".gz", zlib.gzipSync(file, { level: 9 }));
}'
find _site -type f -size +9999999c ! -path "_site/api/v1/*" \( -name "*.html" -o -name "*.json" -o -name "*.txt" \
  -o -name "*.md" -o -name "*.js" -o -name "*.css" -o -name "*.xml" \) | while read -r whole; do
  echo "::warning::$whole is over CloudFront's 10 MB limit for compression and is served whole"
done

# Browsers ask again each time and CloudFront answers from its own copy
# (ops/aws/edge.tf), so a deploy shows at once.
upload() {
  aws s3 sync _site "s3://$AWS_SITE_BUCKET" --only-show-errors \
    --cache-control "public, max-age=0, must-revalidate" "$@"
}
# By type: left alone, a name without an extension is served as a download and
# text carries no charset.
upload --exclude "*" --include "*.html" --content-type "text/html; charset=utf-8"
upload --exclude "*" --include "*.json" --content-type "application/json; charset=utf-8"
upload --exclude "*" --include "*.json.br" --content-type "application/json; charset=utf-8" --content-encoding br
upload --exclude "*" --include "*.json.gz" --content-type "application/json; charset=utf-8" --content-encoding gzip
upload --exclude "*" --include "*.txt" --include ".well-known/openai-apps-challenge" --content-type "text/plain; charset=utf-8"
upload --exclude "*" --include "*.md" --content-type "text/markdown; charset=utf-8"
upload --exclude "*" --include "*.js" --content-type "text/javascript; charset=utf-8"
upload --exclude "*" --include "*.css" --content-type "text/css; charset=utf-8"
upload --exclude "*" --include "*.xml" --content-type "application/xml"
# The rest (images, video, fonts) as its name says, and what this build no
# longer has is removed. The files above are already there and are skipped.
upload --delete

invalidation=$(aws cloudfront create-invalidation --distribution-id "$AWS_DISTRIBUTION" --paths "/*" \
  --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$AWS_DISTRIBUTION" --id "$invalidation"

# The files as they are in the repository, so handler.mjs finds api/ where it
# imports it from. package.json says they are modules.
zip="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/stc-function.zip"
rm -rf "$zip" api/_data
# The data the tools answer from goes with the code (api/_data.js): an
# instance's first search reads its own disk instead of downloading 12 MB.
trap 'rm -rf api/_data' EXIT
mkdir api/_data
for name in data company-cells jobs job-history; do
  if [ -s "_site/api/v1/$name.json" ]; then cp "_site/api/v1/$name.json" api/_data/; fi
done
# resources/read assembles the MCP App from these assets inside Lambda.
zip -qr "$zip" api ops/aws/handler.mjs ops/aws/client-errors.mjs package.json web/favicon.svg \
  web/fonts/InterTight-Variable.woff2 web/fonts/OFL-InterTight.txt \
  web/fonts/dm-sans-latin.woff2 web/fonts/OFL-DMSans.txt -x "api/_contacts.json"
aws lambda update-function-code --function-name "$function" --zip-file "fileb://$zip" \
  --query CodeSha256 --output text > /dev/null
aws lambda wait function-updated-v2 --function-name "$function"
echo "Deployed: site uploaded, edge invalidated, function updated."
