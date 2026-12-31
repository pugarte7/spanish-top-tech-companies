-- PostHog SQL insight: installs in use whose address has a code, by day and week, and
-- how many come back (docs/CONTEXT.md, Counting users). Each row of mcp_install_day is
-- one install's first call of a day, with nothing that says which install.
-- A day's `Vuelven` had been used on another day of the week or were made in an
-- earlier one. A week's were made in an earlier week: within the week, the days of one
-- install cannot be told from those of another.
WITH uses AS (
    SELECT toDate(timestamp) AS day, toString(properties.first_this_week) = 'true' AS first, toString(properties.made) IN ('this_month', 'older') AS earlier
    FROM events
    WHERE event = 'mcp_install_day' AND properties.$mcp_server_name = 'tech-pay-spain'
), spans AS (
    SELECT 'Día' AS span, day AS since, count() AS used, countIf(NOT first OR earlier) AS back FROM uses GROUP BY since
    UNION ALL
    SELECT 'Semana' AS span, toMonday(day) AS since, countIf(first) AS used, countIf(first AND earlier) AS back FROM uses GROUP BY since
)
SELECT span AS `Periodo`, since AS `Desde`, used AS `Instalaciones en uso`, back AS `Vuelven`,
    round(100 * back / nullIf(used, 0)) AS `Porcentaje que vuelve`
FROM spans ORDER BY span = 'Día', since DESC LIMIT 400
