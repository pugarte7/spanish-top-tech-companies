---
slug: conectar-gmail-a-claude-para-buscar-trabajo
title: Conectar Gmail a Claude para buscar trabajo
description: Con Gmail conectado, Claude lee los códigos de los portales de empleo y encuentra las respuestas de las empresas. Cómo hacerlo y qué permisos das.
date: 2026-12-22
updated: 2026-12-22
---
Muchos portales de empleo mandan un código por correo antes de aceptar tu candidatura. Con Gmail conectado, Claude lo lee y termina el envío. También puede encontrar las respuestas de las empresas.

## Conéctalo

1. Abre [los conectores de Claude](https://claude.ai/customize/connectors) y busca Gmail.
2. Inicia sesión con la cuenta de Google que pones en tu CV. Los códigos llegan ahí.
3. En el chat, comprueba que está activo con el botón «+», en «Connectors».

Los conectores de Google están disponibles para todos los usuarios de Claude, según [su ayuda](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors). En Team y Enterprise puede que un propietario tenga que activarlos antes.

## Úsalo en Claude Code

Si entras en Claude Code con tu cuenta de claude.ai, tus conectores aparecen solos. Míralo con `/mcp`. Si entras con una clave de API, no se cargan.

## Qué pedirle

Cuando el portal mande un código:

```
Lee solo el último correo de este portal y dime el código. No abras nada más.
```

Para repasar la semana:

```
Busca respuestas de las empresas de ~/job-search.md desde el lunes. Dime cuáles piden una entrevista y cuáles son un no.
```

## Qué permisos das

Claude puede leer el correo de la cuenta que conectas y también enviar, responder y reenviar. Por defecto te pide aprobación antes de cada una de esas tres acciones, salvo en modo Auto. Fuera de ese modo, lee lo que va a enviar antes de aceptar.

Si no quieres dar acceso a tu correo personal, usa una cuenta de Gmail solo para buscar trabajo. Ponla en el CV y conecta esa.

## Sin conectar Gmail

También funciona. Cuando llegue un código, Claude te lo pide y tú lo pegas en el chat.

Nuestro servidor no ve tu correo en ningún caso. Gmail se conecta a Claude, no a nosotros. Si aún no has conectado las ofertas, empieza por [esta guía](/es/blog/puede-claude-aplicar-a-ofertas-por-mi/).
