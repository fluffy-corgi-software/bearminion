<p align="center">
  <img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/banner.png" alt="BearMinion: a git-based CMS for Astro. Click to edit. Commit to publish." width="100%" />
</p>

<p align="center">
  The BearMinion for the bare minimum. Create an Astro site with visual editing built in: click any text on the page and type. No database to patch at 3 AM, no admin panel, no server.<br />
  Built on <a href="https://astro.build">Astro</a>.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/create-bearminion"><img src="https://img.shields.io/npm/v/create-bearminion?color=169717" alt="npm version" /></a>
  <a href="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush"><img src="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml/badge.svg?branch=main&amp;event=push" alt="CI" /></a>
  <a href="https://github.com/fluffy-corgi-software/bearminion/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-169717" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://bearminion.com"><img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/visual-editing.gif" alt="Visual editing in BearMinion: click the headline and type, add a section, change the brand color, save" width="800" /></a>
</p>

## Quick start

You need [Node.js](https://nodejs.org) 22.23.4 or newer.

```bash
npm create bearminion@latest my-site
```

It asks three things: the folder, the site's name and its web address (press Enter to skip it and set it later in the editor). Then it copies the site, installs it and makes the first git commit.

```bash
cd my-site
npm run dev
```

Open the address it prints: the editor opens around the page. Click any text to change it, and press **Ctrl/Cmd+S** to save. Push the folder to GitHub and import it in Vercel, Netlify or Cloudflare Pages to put it online.

`pnpm create bearminion`, `yarn create bearminion` and `bun create bearminion` work the same way and install with that package manager.

<p align="center">
  <img src="https://raw.githubusercontent.com/fluffy-corgi-software/bearminion/main/.github/assets/editor.png" alt="The BearMinion editor: the navigation, the page with a section toolbar on the hero, and the inspector" width="100%" />
</p>

## Options

Pass options after `--` with npm (`npm create bearminion@latest my-site -- --yes`); pnpm, yarn and bun take them directly.

| Option | What it does |
| --- | --- |
| `--name <name>` | The site's name. Default: from the folder (`my-coffee-shop` becomes "My Coffee Shop") |
| `--url <address>` | Its public address, such as `https://example.com`. Used for search engines, the sitemap and link previews |
| `--storybook` | Also add [Storybook](https://storybook.js.org), a workshop for the theme's components |
| `--pm <manager>` | Install with `npm`, `pnpm`, `yarn` or `bun`. Default: the one you ran |
| `--no-install` | Skip installing |
| `--no-git` | Skip creating a git repository |
| `-y`, `--yes` | Ask nothing and use the defaults, for scripts and AI agents |

> **Don't poke the bear:** the folder must be new or empty (`.git` and `.DS_Store` are fine). It refuses anything else, and neither of us wants to untangle that.

Inside an existing git repository, the site is added as a folder and no new repository is made.

## What you get

The [default BearMinion template](https://github.com/fluffy-corgi-software/bearminion/tree/main/templates/default): an Astro and Tailwind site with nine section types (eight more, Contact included, are one `npx bearminion add` away), the [`bearminion`](https://www.npmjs.com/package/bearminion) editor at the same version as this package, and content as JSON files you own and commit. The template ships inside this package, so it works offline and always matches its editor.

## Learn more

- [bearminion.com](https://bearminion.com), with a demo of the editor
- [Getting started](https://docs.bearminion.com/getting-started/): create, edit and put your site online
- [Documentation](https://docs.bearminion.com)
- [BearMinion on GitHub](https://github.com/fluffy-corgi-software/bearminion)

## License

[MIT](https://github.com/fluffy-corgi-software/bearminion/blob/main/LICENSE) © Jakub Lange
