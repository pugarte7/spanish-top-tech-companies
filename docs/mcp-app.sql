-- STC. Count views reaching each step during the last seven days.
-- One view can review a single job and later review several.
-- handoff_accepted means the chat accepted the request for drafts.
-- handoff_copied means the browser wrote to the clipboard. The user
-- still needs to paste the request into their chat.
-- web_search and claude_connector_clicked only happen on /swipe/, where a
-- person searches without a chat. The searches themselves are web_job_search.
SELECT properties.step AS step, count(DISTINCT distinct_id) AS views
FROM events
WHERE event = 'mcp_app_step'
  AND timestamp >= now() - INTERVAL 7 DAY
GROUP BY properties.step
ORDER BY views DESC

-- Olfon. Run separately. Visits, registrations and confirmations can
-- fall in different periods. These counts cannot be joined by person.
SELECT event, count() AS total
FROM events
WHERE timestamp >= now() - INTERVAL 7 DAY
  AND properties.source = 'stc_mcp_app'
  AND (event IN ('waitlist signed up', 'waitlist confirmed')
       OR (event = '$pageview' AND properties.site = 'waitlist' AND properties.page = 'home'))
GROUP BY event
ORDER BY total DESC
