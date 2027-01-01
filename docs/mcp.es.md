# El MCP por dentro

Para que aplique bien, dale una vez tu CV, dónde y cómo quieres trabajar, el sueldo que pides y tu permiso de trabajo. Después basta una frase:

> Aplica a 5 ofertas de backend en Barcelona.

> Busca ofertas de datos en remoto que pueda hacer desde España y prepárame las tres que mejor encajen.

<img alt="Más de 1.000 portales, leídos cada día, llegan a find_jobs; con tu CV y lo que buscas, find_jobs encuentra las ofertas que te encajan, job_questions lee el formulario, el agente escribe la carta y las respuestas y, si das el sí, la envía desde el navegador y lo anota con report_application" src="img/apply-flow.es.svg" width="100%">

Depende del programa. Claude y ChatGPT las enseñan como tarjetas: a la derecha las que te interesan, a la izquierda las que no. Los demás, como Claude Code, Codex, Hermes, Muse o un asistente en WhatsApp, te las escriben numeradas, de cinco en cinco, y respondes con el número.

## Herramientas

El servidor se llama `tech-pay-spain`. Tu agente elige la herramienta, no tienes que nombrarla.

- `find_jobs` busca entre las ofertas abiertas del día por texto, rol, región, modalidad, nivel, años de experiencia, empresa y sueldo mínimo. Por defecto exige que la oferta publique un mínimo bruto anual en euros que alcance el umbral. Con `salary_mode: "compatible"` también admite rangos cuyo máximo lo alcance y, si falta la cifra, la mediana de la empresa para el rol. Si nada encaja, dice qué filtro sobra y propone las más cercanas.
  Para exigir dos tecnologías usa `must_have: ["python", "django"]`. Puedes priorizar otras con `nice_to_have`, excluir empresas o palabras, y filtrar por idioma, antigüedad de la oferta, contrato, jornada, visado y días de oficina. Usa `compact: true` o `fields` y pasa `next_cursor` como `cursor` con los mismos filtros.
  Empieza con `compact: true` y pide los detalles de las ofertas elegidas con `get_jobs`. Sin región, `location_scope` con `spain` o `international` parte de España. Si indicas `remote` en `region`, se mantienen solo ofertas remotas.
  Para filtrar u ordenar ofertas por sueldo, la estimación necesita al menos dos personas en la misma empresa y el mismo rol en España. Una sola referencia sigue disponible para consulta. Las estimaciones conservan la mediana, el tamaño de la muestra (`people`) y el aviso `few` si hay menos de cinco personas, incluso con `fields`.
  En Workday, `manual_step: "sign_in"` avisa desde la búsqueda de que tienes que iniciar sesión. Abre el enlace y revisa las preguntas antes de preparar las respuestas. Las credenciales se quedan contigo. Si no quieres crear cuentas, pídelo: `no_account: true` quita las ofertas cuyo portal pide una y `left_out_needing_account` dice cuántas. Sin pedirlo no se oculta ninguna.
  Al combinar una ciudad con `workplace: "remote"` se incluyen las ofertas en remoto desde toda España. Usa `location_scope: "local"` para exigir la ciudad o `"international"` para añadir puestos europeos y globales cuya disponibilidad en España hay que confirmar. Revisa `workplace_conflict` cuando las fuentes discrepen.
  `find_jobs`, `match_jobs` y `similar_jobs` omiten por defecto las ofertas de más de 90 días desde su publicación o, si falta la fecha, desde la primera vez que se vieron. `left_out_older_than_90_days` indica cuántas se han omitido. Si solo hay ofertas antiguas, salen como sugerencias con sus días. Usa `include_older: true` para verlas todas o `posted_within_days` para elegir otro plazo. Las ofertas antiguas siguen disponibles por ID. Tampoco salen las candidaturas espontáneas ni las bolsas de talento, que no tienen una vacante detrás: `left_out_open_applications` dice cuántas son, y se ven al nombrarlas en `query` o `role` («candidatura espontánea»).
  El orden por relevancia reparte las ofertas equivalentes entre empresas. `rank` indica la posición global y `diversify: false` desactiva el reparto. `sort_by: "salary"` prioriza los mínimos publicados. `include_first_seen: true` permite usar la primera observación si falta la fecha de publicación.
  Puedes pedir `role: "ingeniero de datos"` o `role: "data engineer"`. Al paginar, repite los filtros y las exclusiones con `next_cursor`. Si no hay resultados, `no_match.retry_with` puede sugerir otra ventana de fechas. Confirma el cambio antes de aplicarlo.
  `applied_aliases` indica los filtros interpretados. Los parámetros desconocidos o contradictorios devuelven un error. `index_quality` resume la cobertura y `no_match.missing_data` identifica los filtros sin datos.
- `match_jobs` muestra qué habilidades menciona cada oferta y cuáles faltan. Envía solo la lista de habilidades y las preferencias. El CV se queda con tu agente.
- `get_jobs` recupera hasta 25 ofertas por ID, `compare_jobs` compara hasta 10 y `similar_jobs` busca alternativas.
- `check_jobs` y `application_requirements` consultan hasta cinco formularios para comprobar su disponibilidad y anticipar preguntas y documentos. Si falla la consulta, la oferta queda sin verificar. Tanto `check_jobs` como `job_questions` pueden completar la modalidad con la descripción actual. Una dirección de oficina por sí sola deja la modalidad sin determinar.
- `salary_benchmark` compara una oferta de sueldo base anual bruto con la mediana para el rol y dice qué porcentaje de los sueldos reportados queda por debajo, como rango si no se sabe con exactitud.
- `job_changes` muestra altas, retiradas, reaperturas y cambios de sueldo o modalidad desde una fecha, o los últimos 7 días si no das ninguna, con el lugar y el enlace de las que siguen abiertas. Guarda `as_of` tras la última página. El historial conserva hasta 30 días o 20.000 cambios. Una retirada del índice por sí sola no confirma el cierre.
- `company_hiring` y `market_insights` muestran hasta 90 días de evolución de las ofertas por empresa y del mercado. Los recuentos miden ofertas abiertas.
- `job_questions` lee en directo el formulario de una oferta: cada pregunta, si es obligatoria y si la respondes tú o el agente.
- `application_guide` da el procedimiento para aplicar por alguien y la plantilla de notas que guarda el agente.
- `report_application` registra el resultado declarado y los pasos del envío. Guarda las notas libres con tu agente. En Hermes, el resultado se queda en tus notas y esta herramienta no está disponible.
- `salary_stats` da el sueldo base mediano, la horquilla y el total para un rol, región y experiencia.
- `top_companies` lista las empresas que más pagan para un rol, región y experiencia. Las que tienen un solo salario en esa selección aparecen al final por orden alfabético.
- `company_salaries` da lo que paga una empresa, en total y por rol, región o experiencia.
- `list_filters` lista roles, regiones, tramos de experiencia y la fecha de los datos.

## Servidor, datos y código

- Streamable HTTP en `https://spanishtoptechcompanies.com/mcp`, sin autenticación y con CORS abierto.
- Para [Hermes](../hermes-catalog/README.md), usa `https://spanishtoptechcompanies.com/api/mcp/hermes`. Esta dirección excluye la analítica de uso y el seguimiento entre sesiones incluso si la petición no identifica al cliente.
- El mismo servidor por stdio, con Node 22 o posterior y sin dependencias: `node scripts/mcp-stdio.mjs`.
- Las ofertas en [jobs.json](https://spanishtoptechcompanies.com/api/v1/jobs.json), los sueldos agregados en [data.json](https://spanishtoptechcompanies.com/api/v1/data.json) y un resumen en [llms.txt](https://spanishtoptechcompanies.com/llms.txt).
- Una [skill para agentes](../skills/tech-pay-spain/SKILL.md) con cómo buscar, aplicar y leer las cifras.
- Gratis para uso no comercial: código [PolyForm Noncommercial 1.0.0](../LICENSE), datos [CC BY-NC-SA 4.0](../LICENSE-DATA). Para uso comercial, escribe a Pablo en X ([@pugarte7](https://x.com/pugarte7)) o [abre un issue](https://github.com/pugarte7/spanish-top-tech-companies/issues/new/choose).

## De dónde salen los sueldos

Las reglas están en [METHODOLOGY.md](../METHODOLOGY.md#the-website-and-the-mcp-server). Las cifras resumen salarios que otras personas han reportado en [Levels.fyi](https://www.levels.fyi) y siguen sujetas a sus condiciones. Pueden estar incompletas, desactualizadas o mal, y no son ofertas ni asesoramiento financiero o legal.
