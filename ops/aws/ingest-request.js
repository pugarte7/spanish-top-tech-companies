// CloudFront Function on /ingest/*: the page sends PostHog its events through
// the site's own name, which ad blockers leave alone, and PostHog knows the
// paths without that first folder.
function handler(event) {
  var request = event.request;
  request.uri = request.uri.replace(/^\/ingest/, '') || '/';
  return request;
}
