-- PostHog SQL insight. Set the date picker, or replace both {filters} with the same timestamp range.
-- Web and MCP totals are joined only on a shared campaign label.
-- Copy attempts can fail and later succeed in one visit. Manual selection is not a confirmed copy.
WITH visits AS (
    SELECT multiIf(event != '$pageview',toString(properties.stc_campaign),
        extractURLParameter(toString(properties.$current_url),'utm_source')!='linkedin','',
        extractURLParameter(toString(properties.$current_url),'utm_campaign')='stc_remote','linkedin_remote',
        extractURLParameter(toString(properties.$current_url),'utm_campaign')='stc_salary','linkedin_salary','') AS label,
        toString(properties.$session_id) AS web_session, event, properties.source_included AS tagged
    FROM events
    WHERE {filters} AND event IN ('$pageview','copy','copy_failed')
        AND properties.$host = 'spanishtoptechcompanies.com'
), web AS (
    SELECT label, uniqExactIf(web_session,event='$pageview') AS visits,
        uniqExactIf(web_session,event='copy') AS copies, uniqExactIf(web_session,event='copy' AND tagged=true) AS opted,
        uniqExactIf(web_session,event='copy_failed') AS manual
    FROM visits WHERE notEmpty(web_session) GROUP BY label
), searches AS (
    SELECT toString(properties.stc_campaign) AS label, properties.$mcp_session_linked=true AS linked,
        if(linked,toString(properties.$session_id),'') AS sid,
        count() AS n, countIf(properties.result_count>0 AND properties.$mcp_is_error=false) AS hits,
        argMin(toInt(coalesce(properties.result_count,0)>0 AND properties.$mcp_is_error=false),tuple(timestamp,coalesce(toInt(properties.batch_position),0))) AS first_success
    FROM events
    WHERE {filters} AND event = '$mcp_tool_call' AND coalesce(properties.internal,false) = false
      AND properties.$mcp_tool_name IN ('find_jobs','match_jobs')
      AND properties.stc_campaign IN ('linkedin_remote','linkedin_salary') AND properties.search_page='initial'
    GROUP BY label,linked,sid
), mcp AS (
    SELECT label, sum(n) AS calls, sum(hits) AS hits, sumIf(n,NOT linked) AS unlinked,
        countIf(linked) AS sessions, countIf(linked AND first_success=1) AS first_hits
    FROM searches GROUP BY label
)
SELECT posts.label AS `Enlace`, coalesce(web.visits,0) AS `Visitas web`, coalesce(web.copies,0) AS `Con copia`,
    coalesce(web.manual,0) AS `Copia manual ofrecida`, coalesce(web.opted,0) AS `Con origen`,
    coalesce(mcp.calls,0) AS `Consultas MCP`, coalesce(mcp.hits,0) AS `Con ofertas`,
    coalesce(mcp.unlinked,0) AS `Sin sesión`, coalesce(mcp.sessions,0) AS `Sesiones MCP`,
    coalesce(mcp.first_hits,0) AS `Primera con ofertas`
FROM (SELECT arrayJoin(['linkedin_remote','linkedin_salary']) AS label) AS posts
LEFT JOIN web ON posts.label=web.label
LEFT JOIN mcp ON posts.label=mcp.label
ORDER BY posts.label LIMIT 10
