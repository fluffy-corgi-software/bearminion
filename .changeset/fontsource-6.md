---
"bearminion": patch
"create-bearminion": patch
---

A new site has a smaller stylesheet and starts on Fontsource 6.

- **Fonts are no longer written into the stylesheet.** It goes from 29 to 16 kB compressed, and a page is not drawn before it has loaded. The fonts are files beside it, and a browser takes only the ones with letters the page uses.
- **Fontsource 6** has the same fonts, cut into other files. No letter is lost, and signs like `→`, `≤` and `№` come from the site's own font now, not from the visitor's system. So the arrow in a button looks the same on every computer. The WOFF files are gone: every browser reads WOFF2.

Your site keeps what it has. To follow, install version 6 of the three `@fontsource` packages in your `package.json` and copy `assetsInlineLimit` from [the starter's `astro.config.ts`](https://github.com/fluffy-corgi-software/bearminion/blob/main/templates/default/astro.config.ts). Without that setting the stylesheet grows instead.
