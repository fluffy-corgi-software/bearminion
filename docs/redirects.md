---
title: Redirects
description: "Send visitors of an old address to a page that exists: the Redirects screen, redirects when a page is deleted or renamed, permanent or temporary, and how Vercel, Netlify, Cloudflare and nginx answer them."
---

You deleted a page. Search engines, old posts and that leaflet at the printer's did not get the memo. A redirect sends their visitors to a page that exists.

Redirects are rows of an old address and where it goes now. Editors manage them without a developer, they live in `content/redirects.json` with the rest of the content, and the next build publishes them.

## Add a redirect

- **By hand.** Settings → **Redirects** in the editor, then **New**. **From** is an address on this site (`/old-page`). **To** is a published page, picked from the list that narrows as you type, or anything you type or paste: `/new-page#team`, or a whole link (`https://…`). **Save** writes it at once; **Edit** on a row opens it again.
- **When you delete a page.** Tick **Redirect the old address** in the confirmation and choose where to. Leave it unticked and the address is simply gone. The delete and the redirect are one change: one commit in the hosted editor, one pull request in pull-request mode. Drafts have no public address, so nothing is asked for them.
- **When you change a slug.** **Redirect … to the new address** under the slug is on. Turn it off if nobody had the old address.

You can paste a whole link to your own site: the domain is dropped.

The address you give when deleting a page follows the same rules. **To** on your own site is kept in the letters your slugs use: `/pocałunek-łez` becomes `/pocalunek-lez`, `/straße` becomes `/strasse`. A link to another site stays as you typed it, since there the plain letters would be another page. So does the name of a file.

## Permanent or temporary

**Type** in the dialog, `307` for a new redirect unless you choose another:

| Type | Use it when |
| --- | --- |
| Temporary `307` | The old address may be back. Search engines keep showing it |
| Permanent `308` | The page moved for good. Search engines switch to the new address |
| Temporary (classic) `302` | Same as `307` for links to pages. The older code, which every host supports |
| Permanent (classic) `301` | Same as `308` for links to pages. The older code, which every host supports |

`307` and `308` also send a submitted form on as it was, which `301` and `302` do not promise. Browsers remember a permanent redirect, so temporary is the safe start; once you know the page is not coming back, change it to permanent, or search engines keep the old address.

A redirect made by deleting or renaming a page is a permanent `301`. Change it in the list if the page is coming back.

## What is checked

The editor refuses a row that cannot work, and says why:

- **From** is a published page. A page always wins over a redirect from its address.
- **To** is an address on this site with no published page, a draft included. Links elsewhere and files (`/menu.pdf`) are not checked.
- **To** is neither an address starting with `/` nor a whole `http://` or `https://` link, or has a space, a quote or a control character in it. Those are refused on the spot, with the field marked.
- Two rows have the same **From**, with or without a trailing slash, or rows lead back to themselves.

Chains are shortened: with `/a` to `/b` and `/b` to `/c`, the list becomes `/a` to `/c` and `/b` to `/c`. When a page moves, rows that led to it follow. When it is deleted without a redirect, they go with it.

A row can stop working later, for example when its page becomes a draft. The build leaves it out with a warning and still succeeds, and the Redirects screen marks it. A `redirects.json` that is malformed stops the build, like any other content file.

An old address may hold letters `a` to `z`, digits, dots, hyphens, underscores and slashes. Patterns (`/blog/*`) and query strings (`/index.php?id=5`) are not supported: hosts disagree about both, so set those up on your host.

## The file

```json
{
  "redirects": [
    { "from": "/old-page", "to": "/new-page", "createdAt": "2026-12-15T09:00:00.000Z" },
    { "from": "/sale", "to": "https://shop.example.com/", "status": 302 }
  ]
}
```

`status` is one of the [types](#permanent-or-temporary), `301` when absent, also in a row you write by hand or add through the [API](dev-api.md): only the dialog starts at `307`. `createdAt` and `updatedAt` are written by the editor, `updatedAt` from the first change on; both may be left out of a row you write by hand. The list is one for the whole site: in another language, write the address with its prefix (`/de/alte-seite`).

## How your host answers

A redirect is an answer from a server: "that moved, go there". A static site is a folder of files, so it is the host that has to give it. What you need to do depends on where the site runs:

| Host | What to do | What visitors get |
| --- | --- | --- |
| Netlify | Nothing | A real redirect |
| Cloudflare | Nothing | A real redirect |
| Vercel | New sites: nothing. A site made before 1.30.1: run the command below once | A real redirect |
| nginx | Include one file | A real redirect |
| Anywhere else | Nothing | A short page that sends them on |

### Netlify and Cloudflare

Their builds are recognised, and `astro build` writes the list into the `_redirects` file both read. If you have a `public/_redirects` of your own, it is kept: your rule wins for the same address, and the rest of yours come after the list.

When the site is built elsewhere and uploaded (a CI job, `wrangler deploy` from your computer), say where it goes in `astro.config.ts`: `bearminion({ redirects: 'cloudflare', ... })`, or `'netlify'`.

Netlify knows `301` and `302` only, so a `308` is published there as `301` and a `307` as `302`. Cloudflare takes 2000 rules in a file and each redirect is two, with and without a trailing slash. What does not fit gets a page.

### Vercel

```sh
npx bearminion add redirects
```

It writes `vercel.ts`, which new sites have from the start, or replaces the one 1.30.0 wrote if you have not edited it. Commit it. Vercel reads the file before each build and takes the list from `content/redirects.json`, up to 2048 redirects. What does not fit gets a page.

- Vercel reads one config only. If the site has a `vercel.json`, the command writes nothing and shows what to put in a `vercel.ts` with your settings.
- The file runs before the site's packages are installed, so it can import from Node only. An `import` from `bearminion` there stops the deploy.
- Vercel reads `:name` and `(…)` in an address as a pattern. In a path the file writes their codes (`Help%3AContents`), which open the same page. A redirect with them in its query (`?t=10:30`) gets a page instead.
- It leaves out an old address where a page is again. The [online editor's](hosted-editor.md) project, which builds from the same repository, redirects nothing.

### nginx

Have the build write `location` lines to a file outside the published folder, and turn off the pages, which are then not needed. In `astro.config.ts`:

```ts
import { writeFileSync } from 'node:fs'
import { siteRedirects, siteRoutes } from 'bearminion'

const nginxRedirects: AstroIntegration = {
  name: 'site:redirects',
  hooks: {
    'astro:build:done': () => {
      const lines = siteRedirects(contentModel, content).flatMap(({ sources, to, status }) =>
        sources.map((from) => `location = ${from} { return ${status} "${to}"; }\n`),
      )
      writeFileSync('redirects.nginx.conf', lines.join(''))
    },
  },
}

export default defineConfig({
  build: { format: 'directory', redirects: false },
  integrations: [/* what is there already */ nginxRedirects],
})
```

Include it in the site's `server` block, and reload nginx after each deploy (`nginx -s reload`): it reads the file only then.

```nginx
server {
  root /var/www/site/dist;
  include /var/www/site/redirects.nginx.conf;
}
```

`siteRedirects(model, content)` gives the rows that work, checked and shortened like above: `{ from, sources, to, status }`. `sources` is the old address with and without a trailing slash, since many hosts compare addresses exactly. Use it the same way for any other server.

### Anywhere else

On a host the build does not know, such as GitHub Pages, `astro build` writes a small page at each old address. The browser opens it and goes on to the new one: at once when the redirect is permanent, after two seconds when it is temporary. The wait is how search engines tell the two apart without a status code, and `307` and `302` are the same there, as are `308` and `301`. The page is `noindex`, names the new address as canonical and stays out of the sitemap.

The pages come from Astro's own [`redirects`](https://docs.astro.build/en/reference/configuration-reference/#redirects). An address already there in your `astro.config.ts` keeps your rule, on every host but Vercel, where `vercel.ts` answers first. With an Astro adapter, the adapter decides how they are sent.

### On your computer

`astro dev` answers old addresses with a `302` whatever the type, so your browser does not remember them.

## In the hosted editor

A save is a commit, so redirects go live with the deploy it starts. In pull-request mode the Redirects screen has a pull request of its own, and a delete carries its redirect in the page's. Two open pull requests that both add a redirect change the same file, so the second can need a merge by hand.
