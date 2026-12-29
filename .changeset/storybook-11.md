---
'bearminion': patch
'create-bearminion': patch
---

A site created with `--storybook` gets Storybook 11. It needs Node.js 22.19 or newer, or 24 and up. `npm run storybook` prints its address and no longer opens the browser by itself. A story of a section starts from the section's own defaults when the home page does not have one, so taking the FAQ off your home page no longer breaks `npm run build-storybook`.

An existing site keeps the Storybook it has. To move it, run `npm install -D storybook@11 @storybook/builder-vite@11 @storybook-astro/framework@2`.
