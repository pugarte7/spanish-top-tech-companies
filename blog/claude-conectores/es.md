---
slug: conectar-un-mcp-a-claude
title: Cómo conectar un MCP a Claude en la web y en el móvil
description: Añade la dirección del MCP una vez en la web de Claude y úsalo también en el móvil. Los pasos, los permisos y qué mirar si no conecta.
date: 2026-12-22
updated: 2026-12-22
---
Se añade una vez en la web de Claude, con la dirección del servidor. Después lo tienes también en la app del móvil, con la misma cuenta. Aquí lo hacemos con un MCP de ofertas de trabajo, y los pasos sirven para cualquier otro.

## Añádelo en la web

1. Abre [los conectores de Claude](https://claude.ai/customize/connectors), pulsa «Add» y luego «Add custom connector».
2. Pega la dirección del servidor y pulsa «Continue». La de las ofertas es `https://spanishtoptechcompanies.com/mcp`.
3. Revisa cómo se inicia sesión. Si Claude ha podido leerlo del servidor, sale marcado con «Detected». El nuestro no pide cuenta: es «No sign-in».
4. Pulsa «Add». Si después sale «Connect», púlsalo.

Algunos botones cambian de nombre según la cuenta. El plan gratuito admite un solo conector propio, según [la ayuda de Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). En Team y Enterprise lo añade antes un propietario de la organización.

## Úsalo en el móvil

Abre la app de Claude con la misma cuenta. No hay que repetir los pasos: un conector ya conectado [funciona en la web, en el ordenador y en el móvil](https://claude.com/docs/connectors/getting-started). Instalar conectores desde el móvil [está en beta](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities), así que añádelo en la web.

Desde el móvil puedes buscar y comparar ofertas. Para enviar una candidatura, Claude te da el enlace y las respuestas preparadas.

## Pídele algo

En el chat, pulsa «+», busca el conector en «Connectors» y comprueba que está activado. Luego pide algo que lo necesite:

```
Busca ofertas de frontend en Valencia o en remoto desde España, de los últimos 14 días. Enséñame cinco y dime qué pide cada formulario.
```

Claude puede pedirte permiso antes de usar una herramienta. «Allow once» vale para esa vez. Con «Always allow» no vuelve a preguntar por ella.

## Decide qué puede hacer

En [tus conectores](https://claude.ai/customize/connectors/yours), abre el conector y busca «Tool permissions». Ahí eliges «Always allow», «Needs approval» o «Blocked» para cada herramienta.

Anthropic no verifica los conectores propios, así que añade solo los de alguien en quien confíes. Las herramientas del nuestro leen ofertas y sueldos, menos una. `report_application` nos dice qué oferta era y cómo terminó el envío, sin datos personales. Si la bloqueas, el resto sigue igual.

## Si no funciona

- **No aparece en el chat.** Mira si está apagado en «+». Fuera de un proyecto, al apagarlo en un chat se apaga también en los nuevos.
- **No te deja añadir otro.** En el plan gratuito tienes que quitar el que ya hay. Ábrelo en tus conectores y pulsa «Remove» en el menú de tres puntos.
- **Otro MCP no conecta.** Claude llega a él desde los servidores de Anthropic. La dirección tiene que ser pública, con HTTPS y en el puerto 443. Uno que solo corre en tu ordenador no vale aquí.

Para que Claude también rellene los formularios, sigue con [esta guía](/es/blog/puede-claude-aplicar-a-ofertas-por-mi/).
