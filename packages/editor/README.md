<p align="center">
  <img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/banner.png" alt="BearMinion: a git-based CMS for Astro. Click to edit. Commit to publish." width="100%" />
</p>

<p align="center">
  The BearMinion for the bare minimum. A git-based CMS for Astro with visual editing: click any text on the page and type. No database to patch at 3 AM, no admin panel, no server.<br />
  Built on <a href="https://astro.build">Astro</a>.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/bearminion"><img src="https://img.shields.io/npm/v/bearminion?color=169717" alt="npm version" /></a>
  <a href="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush"><img src="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml/badge.svg?branch=main&amp;event=push" alt="CI" /></a>
  <a href="https://github.com/fluffy-corgi-software/bearminion/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-169717" alt="MIT license" /></a>
</p>

This package is the engine behind BearMinion. You don't install it on its own: [`npm create bearminion`](https://www.npmjs.com/package/create-bearminion) makes a site with it included.

<p align="center">
  <a href="https://bearminion.com"><img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/visual-editing.gif" alt="Visual editing in BearMinion: click the headline and type, add a section, change the brand color, save" width="800" /></a>
</p>

## Quick start

You need [Node.js](https://nodejs.org) 22.23.4 or newer.

```bash
npm create bearminion@latest my-site
cd my-site
npm run dev
```

It asks for the site's name and web address. Open the address `npm run dev` prints, press **Ctrl+E** (**Cmd+E** on a Mac), click any text to change it, and press **Ctrl/Cmd+S** to save. Push the folder to GitHub and import it in Vercel, Netlify or Cloudflare Pages to put it online.

<p align="center">
  <img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/editor.png" alt="The BearMinion editor: the navigation, the page with a section toolbar on the hero, and the inspector" width="100%" />
</p>

## What you can change

- **Text** right on the page, with bold, italic, code, links and lists
- **Sections**: seventeen ready-made types, each with two to five layouts, added from a visual picker. A new site has nine; `npx bearminion add` brings the rest
- **Pages, menus and footer**, with titles and descriptions for search and sharing
- **Images**: upload, choose how they fill their frame and which part stays in view
- **Colors**: pick three, and the editor builds a full light and dark palette that stays readable
- **Languages**: `npx bearminion add locale de` adds one; translate a page or write it in one language only
- **Categories and tags**: `npx bearminion add taxonomy` sets them up, with archive pages if you want them
- **Redirects**: delete or rename a page and send its old address somewhere that exists

Content is plain JSON in your project, validated on every save and kept in your git history. The editor runs during `astro dev`; the published site is static HTML with nothing from the editor in it.

**Editing online is opt-in.** `npx bearminion add hosted` sets up a second deployment where people sign in with GitHub and edit in the browser. Whoever may push to the repository may edit, and every save is a commit under their name. See [Edit online](https://docs.bearminion.com/hosted-editor/).

<p align="center">
  <img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/design.png" alt="The Design screen: color mode, brand, neutral and link colors, and a preview of every section tone in light and dark mode" width="100%" />
</p>

## Learn more

- [bearminion.com](https://bearminion.com), with a demo of the editor
- [Documentation](https://docs.bearminion.com), including [building your own theme](https://docs.bearminion.com/themes/) on this package and the [Astro integration](https://docs.bearminion.com/integration/)
- [Source and issues](https://github.com/fluffy-corgi-software/bearminion)

Requires Astro 7 and Zod 4 (peer dependencies, already in the template).

## License

[MIT](https://github.com/fluffy-corgi-software/bearminion/blob/main/LICENSE) © Jakub Lange
