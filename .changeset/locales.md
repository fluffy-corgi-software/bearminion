---
"bearminion": minor
"create-bearminion": minor
---

Locales (in progress): `defineLocales({ default, list })` in the content model declares the site's languages. The default keeps today's paths and addresses; other languages live in `content/<locale>/` and are published under `/<locale>/`, with `site.<locale>.json` overriding texts and links of `site.json`. Pages that translate each other share an optional `translation` key. The starter publishes every language with `<html lang>`, `hreflang` and sitemap alternates between linked pages, its own texts per language in `src/i18n/`, and a language switcher shown when `languageSwitcher` is on in `site.json`. In the editor, a language picker switches to the open page's translation (or that language's home page), and the Page tab's Translations card adds a translation as a draft, links an existing page or unlinks one; site settings in another language save only its texts and links. The hosted editor draws and edits every language, and in pull request mode each language's edits get their own branch (`bearminion/page/de/about`, `bearminion/site-de`). A site without `locales` builds and edits exactly as before.
