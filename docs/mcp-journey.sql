-- PostHog SQL insight. Set the date picker, or replace {filters} with a timestamp range.
-- The agent classification is a heuristic shared with the search-by-version insight.
-- A session can contain several searches. Only the form and report share a posting ID.
WITH calls AS (
    SELECT lower(concat(coalesce(toString(properties.$mcp_client_user_agent), ''), ' ', coalesce(toString(properties.$mcp_client_name), ''))) AS caller,
        coalesce(nullIf(toString(properties.$virt_mcp_harness), 'Other'), nullIf(toString(properties.client), ''), 'Otros') AS client_name,
        coalesce(properties.$mcp_session_linked,false) AND notEmpty(coalesce(toString(properties.$session_id),'')) AS linked,
        if(linked,toString(properties.$session_id),'') AS sid,
        properties.$mcp_tool_name IN ('find_jobs','match_jobs') AND
            coalesce(properties.search_page,if(position(toString(properties.$mcp_input_keys),'cursor')>0,'next','initial'))='initial' AS is_search,
        coalesce(toInt(properties.batch_position),0) AS step,
        NOT coalesce(properties.$mcp_is_error,true) AS ok,
        ok AND toInt(properties.result_count)>0 AS hit,
        ok AND properties.$mcp_tool_name='job_questions' AND properties.form_access IN ('read','stored') AS is_form,
        ok AND properties.$mcp_tool_name='report_application' AND properties.application_status='sent' AS sent,
        toString(properties.$mcp_parameters.request.params.arguments.id) AS job,
        timestamp AS t
    FROM events
    WHERE {filters} AND event = '$mcp_tool_call' AND coalesce(properties.internal,false) = false
      AND properties.$mcp_tool_name IN ('find_jobs','match_jobs','job_questions','report_application')
      AND multiIf(position(caller, 'muskis') > 0, 'Script',
          match(caller, 'bot|probe|check|crawl|spider|registry|kitscout|survey|measurement|collector|monitor|liveness|availability|mcpbeat|glama|talaria|catalog|agentrank|census|scan|inspect|index|verif|directory|marketplace|scrap|inventory|observatory|grader|mcpwatch|mcpmeter|audit|sonda')
              OR position(coalesce(toString(properties.$mcp_client_user_agent), ''), '(+') > 0, 'Bot',
          coalesce(toString(properties.$virt_mcp_harness), 'Other') != 'Other'
              OR match(lower(coalesce(toString(properties.$mcp_client_name), '')), '^(hermes|hermes-agent|instinct|anthropic|copilot|pi|omp|omp-coding-agent)$'), 'Agent', 'Script')='Agent'
), sessions AS (
    SELECT client_name, linked, sid, countIf(is_search) AS searches,
        argMinIf(toInt(hit),tuple(t,step),is_search) AS first_success,
        minIf(tuple(t,step),is_search AND hit) AS first_hit,
        groupArrayIf(tuple(tuple(t,step),job),linked AND is_form AND notEmpty(job)) AS forms,
        groupArrayIf(tuple(tuple(t,step),job),linked AND sent AND notEmpty(job)) AS reports
    FROM calls GROUP BY client_name,linked,sid HAVING searches>0
)
SELECT client_name AS `Cliente`, sum(searches) AS `Consultas`,
    round(100.0*sumIf(searches,linked)/sum(searches),1) AS `Con sesión por 100`,
    countIf(linked) AS `Sesiones`, countIf(linked AND first_success=1) AS `Primera con ofertas`,
    countIf(linked AND first_hit.1>toDateTime(0)) AS `Alguna con ofertas`,
    countIf(linked AND first_hit.1>toDateTime(0) AND arrayExists(f -> f.1>first_hit,forms)) AS `Luego formulario`,
    countIf(linked AND first_hit.1>toDateTime(0) AND arrayExists(f -> f.1>first_hit AND arrayExists(r -> r.1>f.1 AND r.2=f.2,reports),forms)) AS `Luego envío declarado`
FROM sessions
GROUP BY client_name ORDER BY sum(searches) DESC LIMIT 200
