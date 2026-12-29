<p align="center">
  <img src=".github/assets/banner.png" alt="BearMinion: a git-based CMS for Astro. Click to edit. Commit to publish." width="100%" />
</p>

<p align="center">
  The BearMinion for the bare minimum. A git-based CMS for Astro with visual editing: click any text on the page and type. No database to patch at 3 AM, no admin panel, no server.<br />
  Built on <a href="https://astro.build">Astro</a>.
</p>

<p align="center">
  <a href="https://bearminion.com"><strong>bearminion.com</strong></a> · <a href="https://docs.bearminion.com">Documentation</a> · <a href="https://docs.bearminion.com/getting-started/">Getting started</a>
</p>

<p align="center">
  <a href="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush"><img src="https://github.com/fluffy-corgi-software/bearminion/actions/workflows/ci.yml/badge.svg?branch=main&amp;event=push" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/bearminion"><img src="https://img.shields.io/npm/v/bearminion?color=169717" alt="npm version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-169717" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://bearminion.com"><img src=".github/assets/visual-editing.gif" alt="Visual editing in BearMinion: click the headline and type, add a section, change the brand color, save" width="800" /></a>
</p>

## Quick start

You need [Node.js](https://nodejs.org) 22.23.4 or newer.

**1. Create your site**

```bash
npm create bearminion@latest my-site
cd my-site
npm run dev
```

It asks for the site's name and web address, then installs everything and makes the first git commit. Add `--storybook` for a component workshop, or see [all options](https://docs.bearminion.com/getting-started/#options).

**2. Edit it**

Open the address it prints (usually http://localhost:4321). The editor opens around the page. Click any text to change it, hover a section to move, add or remove it, and use the shell around the page for pages, menus, colors, media and SEO. Press **Ctrl/Cmd+S** to save.

**3. Put it online**

Push the folder to a GitHub repository and import it in [Vercel](https://vercel.com/new), [Netlify](https://app.netlify.com/start) or [Cloudflare Pages](https://pages.cloudflare.com). Vercel and Netlify detect Astro on their own; on Cloudflare Pages, pick the Astro preset. Before you share the link, set your address under **Site → URL** in the editor, so search engines and link previews point to it.

From then on: edit, save, commit, push. The site rebuilds by itself.

<p align="center">
  <img src=".github/assets/editor.png" alt="The BearMinion editor: the navigation, the page with a section toolbar on the hero, and the inspector" width="100%" />
</p>

## What you can change

- **Text** right on the page, with bold, italic, code, links and lists
- **Sections**: seventeen ready-made types, each with two to five layouts. A new site has nine (hero, steps, gallery, features, text, media, FAQ and more); pricing, stats, testimonials, logos, code tabs, a comparison table, a changelog and the contact form are one command away
- **Pages**: create, rename, set titles and descriptions for search and sharing
- **Menus and footer**: drag to reorder and nest
- **Images**: upload, choose how they fill their frame and which part stays in view
- **Colors**: pick three, and the editor builds a full light and dark palette that stays readable
- **Languages**: `npx bearminion add locale de` adds one; translate a page or write it in one language only, with a language switcher when you want it
- **Categories and tags**: `npx bearminion add taxonomy categories --to blog --archive category`; editors manage the terms, posts are filed from their Page tab, and each term can have archive pages
- **Redirects**: delete or rename a page and send its old address somewhere that exists, or add redirects by hand

<p align="center">
  <img src=".github/assets/design.png" alt="The Design screen: color mode, brand, neutral and link colors, and a preview of every section tone in light and dark mode" width="100%" />
</p>

Your content is plain files in your project, so every change is in your git history and nothing can lock you in. The editor only exists on your computer: the published site is fast, static HTML.

## Let other people edit, online

A client or a colleague should not need a terminal. One command adds a second deployment, at an address such as `admin.example.com`, where people sign in with GitHub and edit in the browser:

```bash
npx bearminion add hosted
```

- **Access is repository access.** Whoever may push to the repository may edit. No extra accounts, passwords or roles.
- **Every save is a commit under the editor's own name**, or a pull request if you want review first.
- **The public site stays static.** The editor is a separate build on its own address and never ships to visitors.

See [Edit online](https://docs.bearminion.com/hosted-editor/).

## Learn more

- [bearminion.com](https://bearminion.com): what it looks like, with a demo of the editor
- [Documentation](https://docs.bearminion.com): the content files, the editor, building your own theme, and the API (source in [docs/](docs/README.md))
- [Template guide](templates/default/README.md): the components that come with your site
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)

## License

[MIT](LICENSE) © Jakub Lange
