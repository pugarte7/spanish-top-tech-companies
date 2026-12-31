-- PostHog SQL insight: how many people use the MCP, by day, week and four weeks
-- (docs/CONTEXT.md, Counting users). For the daily line, keep only span = 'Día'.
-- `Contados` are digests of api/_callers.js, one per person. `Con enlace propio` are
-- installs whose address has a code, counted from mcp_install_day. `Aprox.` stands for
-- the calls with neither (Claude's chat, Cursor's cloud, machines in the United
-- States): those calls over what one counted person makes in the same span. In four
-- weeks an install cannot be told from itself, so its calls go to `Aprox.` there.
-- A visit ends after 30 minutes without calls and counts on the day it starts. It
-- is scheduled when the same person starts one within five minutes of the same
-- time on three other days, so a new schedule is told from the fourth day on, and
-- bulk with 60 calls in ten minutes. A person is the most human of their visits.
WITH calls AS (
    SELECT coalesce(toString(properties.stc_caller), '') AS who, timestamp AS t, toUnixTimestamp(timestamp) AS s,
        toString(properties.stc_caller_by) = 'install' AS coded
    FROM events
    WHERE event = '$mcp_tool_call' AND timestamp >= toDateTime('2026-12-28 00:00:00')
      AND properties.$mcp_server_name = 'tech-pay-spain'
      AND ifNull(toString(properties.internal), '') != 'true'
      AND isNotNull(properties.stc_caller_by)
      AND NOT match(lower(concat(coalesce(toString(properties.$mcp_client_user_agent), ''), ' ', coalesce(toString(properties.$mcp_client_name), ''))),
          'bot|probe|check|crawl|spider|registry|survey|collector|monitor|liveness|availability|catalog|census|scan|inspect|index|verif|directory|marketplace|inventory|observatory|audit')
), gaps AS (
    SELECT who AS code, t, s, if(s - lagInFrame(s, 1, 0) OVER (PARTITION BY who ORDER BY s ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) > 1800, 1, 0) AS starts
    FROM calls WHERE who != ''
), numbered AS (
    SELECT code, t, s, sum(starts) OVER (PARTITION BY code ORDER BY s ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS visit FROM gaps
), visits AS (
    SELECT code, visit, min(first) AS began, sum(n) AS calls, max(n) AS peak
    FROM (SELECT code, visit, intDiv(s, 600) AS slot, min(t) AS first, count() AS n FROM numbered GROUP BY code, visit, slot)
    GROUP BY code, visit
), placed AS (
    SELECT code, toDate(began) AS day, dateDiff('day', toDate('2026-12-28'), toDate(began)) AS nth,
        toHour(began) * 60 + toMinute(began) AS minute, calls, peak
    FROM visits
), habits AS (
    SELECT code, groupArray(tuple(nth, minute)) AS seen FROM placed GROUP BY code
), kinds AS (
    SELECT p.code AS code, p.day AS day, p.calls AS calls,
        multiIf(length(arrayDistinct(arrayMap(x -> x.1, arrayFilter(x -> x.1 != p.nth AND abs(x.1 - p.nth) <= 12
                AND least(abs(x.2 - p.minute), 1440 - abs(x.2 - p.minute)) <= 5, h.seen)))) >= 3, 2,
            p.peak >= 60, 3, 1) AS kind
    FROM placed AS p INNER JOIN habits AS h ON p.code = h.code
), days AS (
    SELECT code, day, kind, sum(calls) AS calls FROM kinds GROUP BY code, day, kind
    UNION ALL
    SELECT '' AS code, toDate(t) AS day, 0 AS kind, count() AS calls FROM calls WHERE who = '' AND NOT coded GROUP BY day
    UNION ALL
    SELECT 'install' AS code, toDate(t) AS day, 4 AS kind, count() AS calls FROM calls WHERE coded GROUP BY day
), spans AS (
    SELECT code, kind, calls, arrayJoin([tuple('Día', day), tuple('Semana', toMonday(day)),
        tuple('4 semanas', toDate('2026-12-28') + 28 * intDiv(dateDiff('day', toDate('2026-12-28'), day), 28))]) AS at
    FROM days
), people AS (
    SELECT at.1 AS span, at.2 AS since, code, min(kind) AS most, sum(calls) AS n, sumIf(calls, kind = 3) AS bulk FROM spans GROUP BY span, since, code
), totals AS (
    SELECT span, since, countIf(code NOT IN ('', 'install')) AS counted, countIf(most = 1) AS by_hand, countIf(most = 2) AS scheduled, countIf(most = 3) AS scripts,
        sumIf(n - bulk, most IN (1, 2)) / nullIf(countIf(most IN (1, 2)), 0) AS each, sumIf(n, code = '' OR (code = 'install' AND span = '4 semanas')) AS uncoded, sum(n) AS all_calls, sum(bulk) AS bulk_calls
    FROM people GROUP BY span, since
), installs AS (
    SELECT at.1 AS span, at.2 AS since, count() AS used
    FROM (SELECT arrayJoin(if(toString(properties.first_this_week) = 'true', [tuple('Día', toDate(timestamp)), tuple('Semana', toMonday(toDate(timestamp)))],
            [tuple('Día', toDate(timestamp))])) AS at
        FROM events WHERE event = 'mcp_install_day' AND properties.$mcp_server_name = 'tech-pay-spain' AND timestamp >= toDateTime('2026-12-28 00:00:00'))
    GROUP BY span, since
)
SELECT t.span AS `Periodo`, t.since AS `Desde`,
    counted + ifNull(i.used, 0) + toInt(round(ifNull(uncoded / each, 0))) AS `Usuarios`,
    counted AS `Contados`, ifNull(i.used, 0) AS `Con enlace propio`, toInt(round(ifNull(uncoded / each, 0))) AS `Aprox. sin código`,
    by_hand AS `En el momento`, scheduled AS `Búsqueda programada`, scripts AS `Script masivo`,
    all_calls AS `Llamadas`, bulk_calls AS `Llamadas de scripts masivos`
FROM totals AS t LEFT JOIN installs AS i ON t.span = i.span AND t.since = i.since
ORDER BY t.span = 'Día', t.span = 'Semana', t.since DESC LIMIT 400
