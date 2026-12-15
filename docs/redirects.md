---
title: Redirects
description: "Send visitors of an old address to a page that exists: the Redirects screen, redirects when a page is deleted or renamed, permanent or temporary, and real HTTP redirects on nginx, Netlify, Cloudflare and Vercel."
---

You deleted a page. Search engines, old posts and that leaflet at the printer's did not get the memo. A redirect sends their visitors to a page that exists.

Redirects are rows of an old address and where it goes now. Editors manage them without a developer, they live in `content/redirects.json` with the rest of the content, and the next build publishes them.

## Add a redirect

- **By hand.** Settings → **Redirects** in the editor, then **New redirect**. **From** is an address on this site (`/old-page`). **To** is a published page, picked from the list that narrows as you type, or anything you type or paste: `/new-page#team`, or a whole link (`https://…`). **Save** writes it at once; **Edit** on a row opens it again.
- **When you delete a page.** Tick **Redirect the old address** in the confirmation and choose where to. Leave it unticked and the address is simply gone. The delete and the redirect are one change: one commit in the hosted editor, one pull request in pull-request mode. Drafts have no public address, so nothing is asked for them.
- **When you change a slug.** **Redirect … to the new address** under the slug is on. Turn it off if nobody had the old address.

You can paste a whole link to your own site: the domain is dropped.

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

## What gets published

With no setup, `astro build` writes a small page at each old address that sends the visitor on: at once when the redirect is permanent, after two seconds when it is temporary, which a new one is unless you change its type. The wait is how search engines tell the two apart without a status code. The page works on every static host, is `noindex`, names the new address as canonical and stays out of the sitemap. Nothing in your site's files has to change: the `bearminion()` integration adds the rows to Astro's [`redirects`](https://docs.astro.build/en/reference/configuration-reference/#redirects). An address already in your own `redirects` in `astro.config.ts` keeps your rule.

It is a page that says "go there", though, not an HTTP redirect with the type you chose: a folder of files cannot answer with a status code. For real ones, which also have no wait, have the build write the file your host reads.

In `astro dev` old addresses redirect at once, always with a `302`, so your browser does not remember them.

## Real redirects from your host

`siteRedirects(model, content)` gives the rows that work, checked and shortened like above: `{ from, sources, to, status }`. `sources` is the old address with and without a trailing slash, since many hosts compare addresses exactly.

Hosts cap how many rules they take, and each redirect is two here, so check your host's limit for a list of many hundreds.

In `astro.config.ts`, write the host's file after the build and turn off the pages, which are then not needed:

```ts
import { writeFileSync } from 'node:fs'
import { siteRedirects, siteRoutes } from 'bearminion'

const hostRedirects: AstroIntegration = {
  name: 'site:redirects',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const lines = siteRedirects(contentModel, content).flatMap(({ sources, to, status }) =>
        sources.map((from) => `${from} ${to} ${status}\n`),
      )
      writeFileSync(new URL('_redirects', dir), lines.join(''))
    },
  },
}

export default defineConfig({
  build: { format: 'directory', redirects: false },
  integrations: [/* what is there already */ hostRedirects],
})
```

### Netlify and Cloudflare

The example above: both read `_redirects` from the published folder. Cloudflare takes all four types. Netlify does not take `307`, so write `301` and `302` there:

```ts
sources.map((from) => `${from} ${to} ${status === 302 || status === 307 ? 302 : 301}\n`)
```

If you have a `public/_redirects` of your own, add to it instead of writing over it.

### nginx

Write `location` lines to a file outside the published folder:

```ts
const lines = siteRedirects(contentModel, content).flatMap(({ sources, to, status }) =>
  sources.map((from) => `location = ${from} { return ${status} "${to}"; }\n`),
)
writeFileSync('redirects.nginx.conf', lines.join(''))
```

Include it in the site's `server` block, and reload nginx after each deploy (`nginx -s reload`): it reads the file only then.

```nginx
server {
  root /var/www/site/dist;
  include /var/www/site/redirects.nginx.conf;
}
```

### Vercel

A build cannot write `vercel.json`: Vercel reads it before the build starts. A [`vercel.ts`](https://vercel.com/docs/project-configuration/vercel-ts) in the project root runs at build time instead. Use one or the other, so move what your `vercel.json` has into `config`:

```ts
import { siteRedirects } from 'bearminion'
import { loadContent } from 'bearminion/astro'
import { contentModel } from './src/lib/content-model'

const content = loadContent('content', contentModel)

export const config = {
  redirects: siteRedirects(contentModel, content).flatMap(({ sources, to, status }) =>
    sources.map((source) => ({ source, destination: to, statusCode: status })),
  ),
}
```

With `@astrojs/vercel` on the public site, the adapter makes real redirects from Astro's `redirects` by itself, but only for the address without a trailing slash unless `trailingSlash: 'always'` is set. `vercel.ts` covers both.

## In the hosted editor

A save is a commit, so redirects go live with the deploy it starts. In pull-request mode the Redirects screen has a pull request of its own, and a delete carries its redirect in the page's. Two open pull requests that both add a redirect change the same file, so the second can need a merge by hand.
