---
"bearminion": minor
"create-bearminion": minor
---

Locales (in progress): `defineLocales({ default, list })` in the content model declares the site's languages. The default keeps today's paths and addresses; other languages live in `content/<locale>/` with `site.<locale>.json` overriding texts and links of `site.json`. Pages may carry an optional `translation` key to link translations. A site without `locales` is unchanged.
