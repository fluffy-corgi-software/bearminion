---
"bearminion": patch
---

The hosted editor now shows the site's own content types and locales. `createHostedEditor()` forwarded only some of the content model to the editor API and left out `types` and `locales`, so the hosted editor listed only the built-in types (home, not found, pages) and had a single language. It now passes the whole content model, so any option added to it later reaches the hosted editor too (#103).
