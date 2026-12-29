---
'bearminion': patch
'create-bearminion': patch
---

A site created with `--storybook` gets Storybook 11, and its stories can be seen and changed with Controls.

- **The editor no longer opens over every story.** Updating `bearminion` brings this to a site that has Storybook already.
- **Sections with motion on are visible.** They wait for a script of the page layout, which a story does not have, so most sections were blank.
- **The Controls of sections, the header and the footer work.** Picking a variant or a tone changed nothing.
- **A section your home page does not have** starts from its own defaults. Taking the FAQ off the page used to break `npm run build-storybook`.
- Storybook 11 needs Node.js 22.19 or newer, or 24 and up. It prints its address and no longer opens the browser by itself.

An existing site keeps its Storybook and its stories. To move it, run `npm install -D storybook@11 @storybook/builder-vite@11 @storybook-astro/framework@2`, then copy `.storybook/preview.css`, `src/stories/` and the `*.stories.ts` files of your components from [the starter](https://github.com/fluffy-corgi-software/bearminion/tree/main/templates/default).
