---
slug: puede-claude-aplicar-a-ofertas-por-mi
title: ¿Puede Claude aplicar a ofertas de trabajo por mí?
description: Sí, con un conector para buscar y un navegador para enviar. Qué hace Claude, qué te toca a ti y cómo montarlo sin usar la terminal.
date: 2026-12-22
updated: 2026-12-22
---
Sí, con tu aprobación en cada envío. Claude necesita dos cosas: un sitio donde buscar ofertas y un navegador donde rellenar el formulario. Aquí las conectas sin abrir una terminal.

## Dale dónde buscar

Nuestro servidor MCP le da las ofertas abiertas en España y en remoto, leídas cada día de los portales de las empresas. Es gratis y no pide cuenta. En la web de Claude:

1. Abre [los conectores](https://claude.ai/customize/connectors) y pulsa «+ Add», luego «Add custom connector».
2. Pega `https://spanishtoptechcompanies.com/mcp` y pulsa «Continue».
3. Como método de acceso elige «No sign-in» y pulsa «Add».
4. En el chat, actívalo con el botón «+», en «Connectors».

El plan gratuito de Claude admite un solo conector propio, según [su ayuda](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). En Team y Enterprise lo añade antes un propietario de la organización.

## Cuéntale qué buscas

Adjunta tu CV y dile dónde quieres trabajar, cuánto pides y si tienes permiso de trabajo. Por ejemplo:

```
Busca ofertas de backend en remoto que pueda hacer desde España, desde 60.000 € publicados. Enséñame las cinco que mejor encajen con mi CV y no envíes nada todavía.
```

Te enseña una lista por empresa. Elige, y prepara la carta y las respuestas de cada formulario.

## Dale un navegador

La candidatura se envía en el portal de la empresa, así que Claude tiene que abrirlo. En el ordenador puede usar la extensión Claude in Chrome. Si no tienes navegador conectado, te da el enlace y las respuestas para que las pegues tú.

## Lo que te toca a ti

- Leer la candidatura completa y decir que sí. Sin eso no se envía.
- Responder a lo que el CV no dice: sueldo, permiso de trabajo, disponibilidad.
- Aceptar los consentimientos de privacidad.
- Resolver los CAPTCHA.
- Crear la cuenta cuando el portal la exige, como suele pasar en Workday.

## Dónde falla

Lo más delicado es subir el CV. Algunos portales aceptan el formulario sin ningún archivo adjunto, así que pide a Claude que compruebe que el nombre del archivo aparece adjunto antes de enviar.

Muchos portales mandan un código por correo. Claude puede leerlo si [conectas Gmail](/es/blog/conectar-gmail-a-claude-para-buscar-trabajo/).
