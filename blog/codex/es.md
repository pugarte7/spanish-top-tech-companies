---
slug: buscar-trabajo-con-codex
title: Cómo buscar trabajo con Codex
description: Conecta las ofertas tech de España a Codex con un comando o con config.toml, y pídele que prepare las candidaturas.
date: 2026-12-22
updated: 2026-12-22
---
Codex busca ofertas en España y en remoto si le conectas nuestro servidor MCP. Es un comando y no pide clave. Lo hemos probado con codex-cli 0.179.0.

## Conéctalo

```
codex mcp add tech-pay-spain --url https://spanishtoptechcompanies.com/mcp
```

Compruébalo con `codex mcp list`. En la columna «Auth» pone «Unsupported», y está bien: el servidor no pide iniciar sesión.

## O edita el archivo

El comando escribe esto en `~/.codex/config.toml`. Puedes añadirlo a mano:

```
[mcp_servers.tech-pay-spain]
url = "https://spanishtoptechcompanies.com/mcp"
```

## Pídele que busque

Abre Codex en la carpeta donde tienes tu CV:

```
Lee cv.pdf. Busca ofertas de backend en Madrid o en remoto desde España, publicadas este mes. Enséñame una lista por empresa y no envíes nada.
```

Cuando elijas, lee el formulario de cada oferta y separa las preguntas. Las que salen del CV las redacta. Las tuyas, como el sueldo o el permiso de trabajo, te las hace juntas en un mensaje.

## Dale un navegador

Para enviar necesita abrir el portal de la empresa. Lo mejor es tu propio Chrome, porque ahí ya tienes tus sesiones abiertas. Codex te pide permiso antes de usarlo y trabaja en pestañas suyas. Instala Playwright Extension desde Chrome Web Store, añade Playwright y reinicia Codex:

```
codex mcp add playwright -- npx @playwright/mcp@0.0.86 --extension --background
```

Al conectar, Chrome te pide que lo permitas. Si prefieres no usar tu Chrome, usa el navegador que traiga tu Codex. Si no trae, añade Playwright sin `--extension --background` y abre uno aparte, sin tus sesiones.

Antes de cada envío te enseña la candidatura completa. Los CAPTCHA los resuelves tú.

## Evita repetir ofertas

Pídele que lleve las notas en `~/job-search.md`. Ahí apunta las ofertas enviadas y las descartadas, y las excluye en la búsqueda siguiente.
