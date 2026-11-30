---
"bearminion": minor
"create-bearminion": minor
---

Locales (in progress): `defineLocales({ default, list })` in the content model declares the site's languages. The default keeps today's paths and addresses; other languages live in `content/<locale>/` and are published under `/<locale>/`, with `site.<locale>.json` overriding texts and links of `site.json`. Pages that translate each other share an optional `translation` key. The starter publishes every language with `<html lang>`, `hreflang` and sitemap alternates between linked pages, its own texts per language in `src/i18n/`, and a language switcher shown when `languageSwitcher` is on in `site.json`. A site without `locales` builds exactly as before.
