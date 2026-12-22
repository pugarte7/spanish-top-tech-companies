"""The home page: a funnel into the MCP server, in Spanish and English.

One minimalist page (white, black and the blue) that gets a reader to connect
their agent: the mascot above a headline with no figure in it, one agent's
logo swapping inside the sentence, the button going down to the link, GitHub
beside it, three figures, three steps, the questions. The page is whole
without JavaScript; web/landing.js adds the mascot, the swapping logo, the
live figures, the copy button and the theme.

site.py owns the head (icons, analytics, link previews) and passes it in, so
this module needs nothing from it and can be previewed on its own.
company_pages.py, market_page.py and blog.py write their pages inside the
same shell().
"""

from __future__ import annotations

import html
import re

REPO = "https://github.com/pugarte7/spanish-top-tech-companies"
MCP = "spanishtoptechcompanies.com/mcp"

# (name, logo in web/agents/), in the order the maintainer ranks them at applying.
AGENTS = [("Instinct", "instinct.jpg"), ("Claude Code", "claude-code.png"), ("Codex", "codex.png"),
          ("Cursor", "cursor.png"), ("Hermes", "hermes.png"), ("Grok", "grok.jpg"), ("Muse", "muse.jpg")]

GITHUB_ICON = ('<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8'
               'c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94'
               '-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66'
               '.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12'
               ' 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82'
               ' 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46'
               '.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>')
STAR_ICON = ('<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" '
             'd="M8 .8l2.2 4.6 5 .7-3.6 3.5.9 5L8 12.2l-4.5 2.4.9-5L.8 6.1l5-.7Z"/></svg>')
ARROW_ICON = ('<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" '
              'stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>')
SUN_ICON = ('<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" '
            'stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 '
            '4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>')
MOON_ICON = ('<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" '
             'stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/></svg>')

# The page's words. **Two asterisks** around words put them in the blue; the
# answers under `faq` take none. `sub` holds {agent} where the swapping logo
# goes; an answer may hold {readme}, the link to the README. `search` is the
# <title>, written for what people type into a search engine; `title` is the
# headline a link preview shows.
TEXT = {
    "es": {
        "name": "Spanish Top Tech Companies",
        "title": "Aplica a miles de trabajos en tech con tu agente · Spanish Top Tech Companies",
        "search": "Trabajo tech en España y en remoto: tu agente de IA aplica por ti · Spanish Top Tech Companies",
        "description": ("Servidor MCP gratuito para Claude Code, Codex o Cursor: tu agente busca trabajo tech en "
                        "España o en remoto, compara sueldos cuando hay datos y aplica con tu sí."),
        "h1": "Aplica a **miles de trabajos** en tech con tu agente",
        "sub": "Haz que {agent} aplique por ti. **Gratis.**",
        "agents": "tu agente", "cta": "Conéctalo a tu agente", "github": "Ver en GitHub",
        "stars": "{n} estrellas en GitHub", "theme": "Modo claro u oscuro", "mascot": "Mascota: España con dos ojos y seis brazos que envían CVs",
        "stats": ("llamadas a herramientas", "ofertas indexadas", "empresas"),
        "connect": ("Conéctalo", "Un minuto, con el agente que ya usas.",
                    "Pégalo en el chat de tu agente, o añádelo como servidor MCP. **Sin registro ni claves.**"),
        "copy": "Copiar", "copied": "Copiado",
        "manual": "No se pudo copiar. Mantén pulsado el enlace o selecciónalo y elige Copiar.",
        "address": "Enlace completo del servidor MCP",
        "origin": "Incluir el origen de LinkedIn en el enlace para contar las consultas de esta publicación.",
        "how": ("Cómo funciona", "Tu agente hace el trabajo, tú decides."),
        "steps": (("Conéctalo", "Un enlace en tu agente. **Sin registro, sin claves y sin instalar nada.**"),
                  ("Pídele ofertas", "Prueba con «backend en remoto» o «data engineer en Barcelona». Tu agente te "
                                     "enseña **las que encajan**, con el sueldo cuando la oferta lo publica."),
                  ("Aplica con tu sí", "Rellena el formulario con tu CV, te pregunta lo que no sabe y envía **solo "
                                       "cuando lo apruebas**.")),
        "faq_title": "Preguntas frecuentes",
        "faq": (("¿Es gratis?", "Sí, sin registro ni claves. Lo único que puede costarte dinero es tu propio agente."),
                ("¿Para qué roles hay ofertas?", "Para todos los que las empresas tienen abiertos: ingeniería, datos, "
                 "producto, diseño, ventas, marketing y los demás."),
                ("¿Qué empresas salen?", "Las que tienen ofertas en España, o en remoto abiertas a España o Europa. "
                 "La mayoría son tecnológicas o buscan perfiles técnicos. No hace falta que publiquen el sueldo. "
                 "Buscamos empresas nuevas cada semana."),
                ("¿De dónde salen las ofertas?", "De los portales de empleo de las empresas, que leemos cada día. "
                 "Por defecto, la búsqueda omite las de más de 90 días. Si un puesto en remoto es para Europa o todo "
                 "el mundo, confirma que puedas trabajar desde España."),
                ("¿Sabré cuánto pagan?", "A veces. Muchas ofertas no publican el sueldo, y salen igual. Cuando hay "
                 "datos de Levels.fyi, tu agente te da la mediana de la empresa en España como referencia. Si pides "
                 "un sueldo mínimo, por defecto solo salen las ofertas que publican uno igual o mayor."),
                ("¿Envía candidaturas sin preguntarme?", "No. Te enseña la candidatura completa y solo la envía "
                 "cuando dices que sí."),
                ("¿Cómo envía las candidaturas?", "En el portal de la empresa. Te pide permiso para usar tu "
                 "Chrome, donde ya tienes tus sesiones abiertas. Si prefieres que no, usa otro navegador. Si no puede "
                 "usar ninguno, te da el enlace y las respuestas. Los CAPTCHA y los inicios de sesión los haces tú."),
                ("¿Se inventa respuestas?", "No. Rellena con lo que dice tu CV y te pregunta lo que falta. Las "
                 "preguntas de opinión son tuyas."),
                ("¿Qué datos míos se guardan?", "Tu CV y tus respuestas se quedan con tu agente hasta que decidas "
                 "enviarlos a una empresa. Medimos el uso de la web y de las herramientas, algunos filtros, "
                 "las ofertas consultadas y el estado que comunica tu agente. Consulta el aviso de privacidad al pie."),
                ("¿Con qué agentes funciona?", "Con cualquiera que admita MCP: Claude, ChatGPT, Claude Code, Codex, "
                 "Cursor, Hermes, Grok, Instinct, Muse y los demás. En Claude y ChatGPT las ofertas salen en tarjetas "
                 "y eliges deslizando. Donde no hay tarjetas salen como texto en el chat, y respondes con el número."),
                ("No me funciona, ¿qué hago?", "En {readme} está cómo conectarlo y cómo usarlo. Si sigue sin "
                 "funcionar, abre ahí un issue y di qué agente usas.")),
        "readme": "GitHub", "legal": "Aviso legal y privacidad",
        "guides": "Guías", "market": ("Ofertas de hoy", "/es/mercado/"),
    },
    "en": {
        "name": "Spanish Top Tech Companies",
        "title": "Apply to thousands of tech jobs with your agent · Spanish Top Tech Companies",
        "search": "Tech jobs in Spain and remote: your AI agent applies for you · Spanish Top Tech Companies",
        "description": ("A free MCP server for Claude Code, Codex or Cursor: your agent finds tech jobs in Spain "
                        "or remote, compares pay when available and applies with your approval."),
        "h1": "Apply to **thousands of tech jobs** with your agent",
        "sub": "Have {agent} apply for you. **Free.**",
        "agents": "your agent", "cta": "Connect it to your agent", "github": "See it on GitHub",
        "stars": "{n} stars on GitHub", "theme": "Light or dark mode", "mascot": "Mascot: Spain with two eyes and six arms sending CVs",
        "stats": ("total tool calls", "indexed jobs", "companies"),
        "connect": ("Connect it", "One minute, with the agent you already use.",
                    "Paste it into your agent's chat, or add it as an MCP server. **No sign-up, no keys.**"),
        "copy": "Copy", "copied": "Copied",
        "manual": "Couldn’t copy automatically. Press and hold the link or select it, then choose Copy.",
        "address": "Full MCP server URL",
        "origin": "Include the LinkedIn post in the link to help count searches from this post.",
        "how": ("How it works", "Your agent does the work, you decide."),
        "steps": (("Connect it", "One link in your agent. **No sign-up, no keys, nothing to install.**"),
                  ("Ask it for jobs", "Try “remote backend” or “data engineer in Barcelona”. Your agent shows you "
                                      "**the ones that fit**, with the pay when the posting states it."),
                  ("Apply with your yes", "It fills in the form from your CV, asks you what it does not know and "
                                          "sends **only when you approve**.")),
        "faq_title": "Questions",
        "faq": (("Is it free?", "Yes, with no sign-up and no keys. The only thing that may cost you money is "
                 "your own agent."),
                ("Which roles are there postings for?", "Every role the companies have open: engineering, data, "
                 "product, design, sales, marketing and the rest."),
                ("Which companies are in it?", "Those with jobs in Spain, or remote jobs open to Spain or Europe. "
                 "Most are tech companies or hire for technical roles. They do not have to publish the pay. "
                 "We look for new companies every week."),
                ("Where do the postings come from?", "From the companies’ own job boards, which we read every day. "
                 "Searches leave out postings older than 90 days by default. If a remote job is for Europe or "
                 "the whole world, check that you can work from Spain."),
                ("Will I know what they pay?", "Sometimes. Many postings do not state the pay, and they are listed "
                 "all the same. When there is Levels.fyi data, your agent gives you the company’s median in Spain "
                 "as a reference. If you ask for a minimum, by default you only get postings that state "
                 "that much or more."),
                ("Does it send applications without asking me?", "No. It shows you the whole application and sends "
                 "it only when you say yes."),
                ("How does it send applications?", "On the company’s job board. It asks to use your Chrome, where "
                 "you are already signed in. If you would rather not, it uses another browser. If it cannot use any, "
                 "it gives you the link and the answers. CAPTCHAs and sign-ins are yours to do."),
                ("Does it make up answers?", "No. It fills in what your CV says and asks you for the rest. Opinion "
                 "questions are yours to answer."),
                ("What data of mine is stored?", "Your CV and answers stay with your agent until you choose to "
                 "send them to an employer. We measure website and tool usage, some filters, postings viewed and "
                 "the outcome your agent reports. See the privacy notice below."),
                ("Which agents does it work with?", "Any that supports MCP: Claude, ChatGPT, Claude Code, Codex, "
                 "Cursor, Hermes, Grok, Instinct, Muse and the rest. In Claude and ChatGPT the postings come as cards "
                 "you swipe. Where there are no cards they come as text in the chat, and you answer with the number."),
                ("It is not working. What do I do?", "{readme} explains how to connect it and how to use it. "
                 "If it still does not work, open an issue there and say which agent you use.")),
        "readme": "GitHub", "legal": "Legal and privacy",
        "guides": "Guides", "market": ("Jobs today", "/en/market/"),
    },
}


def ink(text: str) -> str:
    """Escaped, with **words** in the blue."""
    return re.sub(r"\*\*(.+?)\*\*", r"<mark>\1</mark>", html.escape(text))


def grouped(n: int, lang: str) -> str:
    return f"{n:,}".replace(",", "." if lang == "es" else ",")


def faq_ld(lang: str) -> dict:
    """The questions as schema.org FAQPage, answers in plain text."""
    t = TEXT[lang]
    return {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q,
         "acceptedAnswer": {"@type": "Answer", "text": a.replace("{readme}", f"GitHub ({REPO})")}}
        for q, a in t["faq"]]}


def site_ld(lang: str, url: str) -> dict:
    """The site and the server as schema.org WebSite and SoftwareApplication:
    Google takes the name it shows beside a result from the first."""
    t = TEXT[lang]
    return {"@context": "https://schema.org", "@graph": [
        {"@type": "WebSite", "name": t["name"], "url": url, "inLanguage": lang},
        {"@type": "SoftwareApplication", "name": t["name"], "description": t["description"], "url": url,
         "applicationCategory": "BusinessApplication", "operatingSystem": "Any", "isAccessibleForFree": True,
         "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"}}]}


def cta(lang: str) -> str:
    """The one blue button, which goes down to the link."""
    return f'<a class="cta" href="#conectar" data-track="cta">{html.escape(TEXT[lang]["cta"])} {ARROW_ICON}</a>'


def connect(lang: str) -> str:
    """The section with the link to copy, the one thing every page asks for."""
    t = TEXT[lang]
    e = html.escape
    logos = "".join(f'<img src="/agents/{file}" alt="{e(name)}" title="{e(name)}" width="28" height="28" '
                    f'loading="lazy">' for name, file in AGENTS)
    return f"""<section class="block" id="conectar">
  <h2>{e(t['connect'][0])}</h2><p>{e(t['connect'][1])}</p>
  <div class="one">
    <label class="origin" hidden><input type="checkbox" autocomplete="off"> {e(t['origin'])}</label>
    <button class="copy" type="button" data-copy="https://{MCP}"><code>{MCP}</code><span aria-live="polite">{e(t['copy'])}</span></button>
    <div class="manual" hidden>
      <small id="copy-help" role="status">{e(t['manual'])}</small>
      <textarea class="ph-no-capture" readonly rows="3" spellcheck="false" aria-label="{e(t['address'])}" aria-describedby="copy-help">https://{MCP}</textarea>
    </div>
    <small>{ink(t['connect'][2])}</small>
    <div class="logos">{logos}</div>
  </div>
</section>"""


def shell(lang: str, *, title: str, share: str, description: str, head: str, version: str,
          paths: dict[str, str], header: str, sections: str, guides: bool = False) -> str:
    """A whole document around one page's `header` and `sections`: the top bar,
    the footer, the stylesheet and the scripts. `title` is the <title> and
    `share` the headline of a link preview; `head` is everything site.py puts
    in <head> after them; `paths` is the page's address in each language, for
    the switch; `version` goes on the asset URLs. `guides` puts the guides and
    the market page in the footer: every page but the company ones, on trial."""
    t = TEXT[lang]
    e = html.escape
    langs = " / ".join(f'<b>{code.upper()}</b>' if code == lang else f'<a href="{path}" hreflang="{code}">{code.upper()}</a>'
                       for code, path in paths.items())
    more = (f'<a href="/{lang}/blog/">{e(t["guides"])}</a><a href="{t["market"][1]}">{e(t["market"][0])}</a>'
            if guides else "")
    # A guide has its headline inside its own column.
    top = f'<header class="center">\n{header}\n</header>\n' if header else ""
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{e(t['name'])}">
<meta property="og:title" content="{e(share)}">
<meta property="og:description" content="{e(description)}">
<meta name="color-scheme" content="light dark">
<script>try {{ const t = localStorage.getItem("theme"); if (t) document.documentElement.dataset.theme = t; }} catch (_) {{}}</script>
{head}
<link rel="preload" href="/fonts/InterTight-Variable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/landing.css?v={version}">
</head>
<body data-lang="{lang}" data-say-copy="{e(t['copy'])}" data-say-copied="{e(t['copied'])}" data-mascot="{e(t['mascot'])}">
<div class="page">
<nav class="nav wrap">
  <span class="langs">{langs}</span>
  <a class="brand" href="/{lang}/">{e(t['name'])}</a>
  <button type="button" id="theme" class="ph-no-capture" title="{e(t['theme'])}" aria-label="{e(t['theme'])}"><span class="sun">{SUN_ICON}</span>/<span class="moon">{MOON_ICON}</span></button>
</nav>
{top}<main>
{sections}
</main>
<footer class="foot wrap"><span>{e(t['name'])}</span><span>{more}<a href="{REPO}" target="_blank" rel="noopener">GitHub</a><a href="/{lang}/legal/">{e(t['legal'])}</a></span></footer>
</div>
<script src="/mascot.js?v={version}" defer></script>
<script src="/landing.js?v={version}" defer></script>
</body>
</html>
"""


def page(lang: str, *, head: str, stars: int | None, version: str) -> str:
    """One language's home page. `stars` is the repo's count at build time
    (the script brings it up to date); `head` and `version` are shell()'s."""
    t = TEXT[lang]
    e = html.escape
    logos = "".join(f'<span{" data-on" if i == 0 else ""}><img src="/agents/{file}" alt="{e(name)}" '
                    f'width="32" height="32"></span>' for i, (name, file) in enumerate(AGENTS))
    agent = f'<span class="rot" data-rot role="img" aria-label="{e(t["agents"])}">{logos}</span>'
    count = (f'<em title="{e(t["stars"].replace("{n}", grouped(stars, lang)))}">{STAR_ICON}'
             f'<span data-stars>{grouped(stars, lang)}</span></em>') if stars else ""
    github = (f'<a class="btn2" href="{REPO}#readme" target="_blank" rel="noopener" data-track="github">'
              f'{GITHUB_ICON}{e(t["github"])}{count}</a>')
    stat = lambda key, label: f'<div data-stat="{key}"><b>&nbsp;</b><span>{e(label)}</span></div>'
    steps = "".join(f'<li><i>{k}</i><div><b>{e(a)}</b><p>{ink(b)}</p></div></li>'
                    for k, (a, b) in enumerate(t["steps"], 1))
    readme = f'<a href="{REPO}#readme" target="_blank" rel="noopener">{t["readme"]}</a>'
    faq = "".join(f'<details><summary>{e(q)}</summary><p>{e(a).replace("{readme}", readme)}</p></details>'
                  for q, a in t["faq"])
    header = f"""  <div class="scene" data-scene></div>
  <h1>{ink(t['h1'])}</h1>
  <p class="sub">{ink(t['sub']).replace("{agent}", agent)}</p>
  <div class="btns">{cta(lang)}{github}</div>
  <div class="stats">{stat("calls", t['stats'][0])}{stat("postings", t['stats'][1])}{stat("companies", t['stats'][2])}</div>
  <time class="index-date" hidden></time>"""
    sections = f"""{connect(lang)}
<section class="block">
  <h2>{e(t['how'][0])}</h2><p>{e(t['how'][1])}</p>
  <ol class="steps">{steps}</ol>
</section>
<section class="block faq">
  <h2>{e(t['faq_title'])}</h2>
  {faq}
</section>"""
    return shell(lang, title=t["search"], share=t["title"], description=t["description"], head=head,
                 version=version, paths={"es": "/es/", "en": "/en/"}, header=header, sections=sections, guides=True)
