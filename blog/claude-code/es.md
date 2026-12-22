---
slug: buscar-trabajo-con-claude-code
title: Cómo buscar trabajo con Claude Code
description: Un comando para conectar las ofertas tech de España a Claude Code, otro para darle navegador y qué pedirle después.
date: 2026-12-22
updated: 2026-12-22
---
Un comando conecta Claude Code a las ofertas abiertas en España y en remoto. Con otro le das un navegador y puede rellenar los formularios. El primero lo hemos probado con la versión 2.1.354.

## Conecta las ofertas

```
claude mcp add --transport http --scope user tech-pay-spain https://spanishtoptechcompanies.com/mcp
```

`--scope user` lo deja disponible en todas tus carpetas. Sin él, solo funciona en la carpeta donde lo ejecutas. Comprueba que ha conectado:

```
claude mcp list
```

Tiene que salir esta línea:

```
tech-pay-spain: https://spanishtoptechcompanies.com/mcp (HTTP) - ✔ Connected
```

Si ya tenías una sesión abierta, ciérrala y abre otra. Dentro, `/mcp` enseña los servidores conectados.

## Dale tu CV una vez

Abre Claude Code en la carpeta donde tienes el CV y pídele que lo lea:

```
Lee cv.pdf y empieza mis notas de búsqueda en ~/job-search.md. Pregúntame lo que falte: roles, ciudad o remoto, sueldo y permiso de trabajo.
```

Las notas se quedan en tu ordenador. Guardan tus respuestas y las ofertas ya vistas, para que otro día no te pregunte lo mismo ni te repita ofertas.

## Pídele ofertas concretas

- «Ofertas de datos en Barcelona o híbridas, publicadas en los últimos 14 días.»
- «Remoto desde España con Go y Kubernetes, las dos obligatorias.»
- «Compara estas tres y dime qué pide cada formulario.»

Por defecto la búsqueda omite las ofertas de más de 90 días. Si quieres verlas, díselo.

## Dale un navegador para enviar

Lo mejor es tu propio Chrome, porque ahí ya tienes tus sesiones abiertas. Claude te pide permiso antes de usarlo y trabaja en pestañas suyas. Si tienes la extensión Claude in Chrome, ejecuta `/chrome` dentro de la sesión. Si no, instala Playwright Extension desde Chrome Web Store y añade Playwright:

```
claude mcp add playwright -- npx @playwright/mcp@0.0.86 --extension --background
```

Reinicia Claude Code después. Al conectar, Chrome te pide que lo permitas. Si prefieres no usar tu Chrome, usa el navegador que traiga la aplicación. Si no trae, añade Playwright sin `--extension --background` y abre uno aparte, sin tus sesiones.

Te enseña cada candidatura completa y espera a que digas que sí.

## Si no conecta

- **No aparece en la lista.** Lo añadiste sin `--scope user` y estás en otra carpeta.
- **Sale «Failed to connect».** Prueba la dirección desde otra red. Algunas VPN de empresa bloquean servidores externos.
- **Dice que no hay ofertas.** Quita un filtro. El servidor propone las más parecidas y dice qué filtro no cumplen.
