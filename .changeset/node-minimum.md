---
"bearminion": patch
"create-bearminion": patch
---

A new site needs Node.js 22.23.4 or newer, and `npm create bearminion` checks that before it creates anything.

Astro raised its own minimum to 22.23.4 in 7.5, and a new site starts on that Astro. Our docs still said 22.12, so on an older Node.js the site was created and installed, and then `npm run build` stopped with "not supported by Astro".

- **`npm create bearminion` stops first** on an older Node.js, names your version and the one you need, and leaves no folder behind. Before Node.js 20.12 it used to end in a `SyntaxError`.
- **The docs and `engines` of `create-bearminion` say 22.23.4.** Every newer major works too.

No file of an existing site changes. The `bearminion` package still accepts Node.js 22.12, so a site that stays on Astro 7.3 keeps working on it. Updating Astro to 7.5 is what brings the new minimum.
