// CloudFront Function (cloudfront-js-2.0) on every request but /ingest, before
// the cache: what vercel.json's redirects and rewrites did, and its firewall's
// rule against exploit probes. edge.tf puts the site's name where SITE_HOST is.
// tests/edge.test.mjs runs it against what production answered on 2026-12-21.
var APEX = '${site_host}';
// Scanners looking for WordPress, PHP and secrets: refused before the bucket
// or the function is asked.
var PROBE = /^\/(wp-(admin|login|content|includes)|\.git\/|\.env|\.aws\/|phpmyadmin|xmlrpc\.php)|\.(php|aspx?|jsp|cgi)$/;

function query(request) {
  var pairs = [];
  for (var key in request.querystring) {
    var q = request.querystring[key];
    var values = q.multiValue ? q.multiValue : [q];
    for (var i = 0; i < values.length; i++) pairs.push(values[i].value === '' ? key : key + '=' + values[i].value);
  }
  return pairs.length ? '?' + pairs.join('&') : '';
}

function redirect(status, to) {
  return { statusCode: status, statusDescription: status === 307 ? 'Temporary Redirect' : 'Permanent Redirect',
    headers: { location: { value: to } } };
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var host = request.headers.host ? request.headers.host.value : '';
  if (host === 'www.' + APEX) return redirect(308, 'https://' + APEX + uri + query(request));
  if (PROBE.test(uri)) {
    return { statusCode: 403, statusDescription: 'Forbidden',
      headers: { 'content-type': { value: 'text/plain; charset=utf-8' } }, body: 'Forbidden\n' };
  }
  // For the function (ops/aws/handler.mjs): the name asked for and whether it is an
  // MCP client opening a stream, which CloudFront does not pass on, and the
  // viewer's address. Whatever a client sent is replaced.
  var accept = request.headers.accept ? request.headers.accept.value : '';
  var stream = accept.indexOf('text/event-stream') >= 0 && accept.indexOf('text/html') < 0;
  request.headers['x-stc-edge'] = { value: host + ' ' + event.viewer.ip + (stream ? ' stream' : '') };
  // The function's own addresses are answered as they are.
  if (uri === '/mcp' || uri === '/mcp/' || uri === '/star' || uri.indexOf('/star/') === 0 ||
      (uri.indexOf('/api/') === 0 && uri.indexOf('/api/v1/') !== 0)) return request;

  var q = query(request);
  if (uri === '/') return redirect(307, '/es/' + q);
  if (uri === '/swipe') return redirect(308, '/swipe/' + q);
  // The salary pages the site had until 2026-11, and the company lists.
  var old = /^\/(es\/salarios|en\/salaries)(\/.*)?$/.exec(uri);
  if (old) return redirect(308, '/' + old[1].slice(0, 2) + '/' + q);
  if (uri === '/es/empresas' || uri === '/en/companies') return redirect(307, uri.slice(0, 4) + q);
  // A page is a folder: /es/legal is /es/legal/. A name with a dot is a file.
  if (/^\/(es|en)(\/([^\/.]+\/)*[^\/.]+)?$/.test(uri)) return redirect(308, uri + '/' + q);

  if (uri === '/api/v1/boards.json') request.uri = '/api/v1/boards-list.json';
  else if (uri.charAt(uri.length - 1) === '/') request.uri = uri + 'index.html';
  // CloudFront compresses nothing over 10 MB, which jobs.json is, so
  // scripts/deploy_aws.sh stores each file of /api/v1/ compressed as well.
  if (/^\/api\/v1\/[^\/]+\.json$/.test(request.uri)) {
    var takes = request.headers['accept-encoding'] ? request.headers['accept-encoding'].value : '';
    if (/\bbr\b/.test(takes)) request.uri += '.br';
    else if (/\bgzip\b/.test(takes)) request.uri += '.gz';
  }
  return request;
}
