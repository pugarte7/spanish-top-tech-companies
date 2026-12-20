-- Latest snapshot in the PostHog SQL editor. Each window has its own distinct IP count.
SELECT timestamp AS window_end,
       properties.affected_ips_24h AS affected_ips_24h,
       properties.active_ips_24h AS active_ips_24h,
       properties.affected_pct_24h AS affected_pct_24h,
       properties.rejected_requests_24h AS rejected_requests_24h,
       properties.affected_ips_other_clients_24h AS affected_ips_except_antigravity_24h,
       properties.rejected_requests_antigravity_24h AS antigravity_rejections_24h,
       properties.firewall_429_24h AS firewall_429,
       properties.application_429_24h AS application_429,
       properties.project_usd_24h AS project_usage_usd,
       properties.observability_usd_24h AS observability_usd,
       properties.cache_read_usd_24h AS cache_read_usd,
       properties.cache_write_usd_24h AS cache_write_usd,
       properties.firewall_limit_usd_24h AS firewall_limit_usd,
       properties.post_requests_24h AS post_requests,
       properties.post_invocations_24h AS post_invocations,
       properties.affected_ips_1h AS affected_ips_1h,
       properties.active_ips_1h AS active_ips_1h,
       properties.rejected_requests_1h AS rejected_requests_1h
FROM events
WHERE event = 'mcp_rate_limit_summary'
  AND distinct_id = 'mcp-rate-limit-reporter'
ORDER BY timestamp DESC
LIMIT 1
