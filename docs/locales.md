---
title: Locales
description: "Publish a site in more than one language: add a language, translate pages or write pages in one language only, link translations, a language switcher, hreflang and the sitemap, and how to update a site made before 1.27."
---

A site can be written in any number of languages. The first one keeps everything a one-language site has: its files, its addresses, its settings. Every other language gets a folder in `content/` and a prefix in the address: the German version of `/about` might live at `/de/uber-uns`.

If your site speaks one language, skip this page. Nothing here is on until you add a language, and a site without one builds exactly as before.

## Add a language

```sh
npx bearminion add locale de
```

Use any lowercase language tag: `de`, `fr`, `pl`, `pt-br`. The command:

- declares the languages in `src/lib/content-model.ts`, the site's own language first (`lang` in `content/site.json`, `en` when it has none):

  ```ts
  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  ```

- copies the home page to `content/de/pages/index.json` as a **draft**, and the 404 page next to it;
- copies the theme's English texts to `src/i18n/de.json`, for you to translate;
- brings the site's own files up to the ones that publish more than one language (see [Upgrading](#upgrading)).

Nothing in German is published yet: a language goes live when its home page is published. Run the command again for each language. It stops, before writing anything, when the code is not a language tag, is already the site's language, or would take an address something else has: a page at `/de`, or a content type called `de`.

## Where each language lives

| What | The site's language | Another language (`de`) |
| --- | --- | --- |
| Pages, home, 404 | `content/pages/<slug>.json` at `/<slug>` | `content/de/pages/<slug>.json` at `/de/<slug>` |
| Entries of a type | `content/<type>/<slug>.json` | `content/de/<type>/<slug>.json` |
| Singles | `content/singles/<id>.json` | `content/de/singles/<id>.json` |
| Site settings | `content/site.json` | `content/site.de.json`: only what German changes |
| Theme texts | `src/i18n/en.json` | `src/i18n/de.json` |

The site's own language never moves: its files and addresses stay where they were before you added a second language, so links, bookmarks and search rankings keep working.

## Pages in one language or several

A page does not have to exist in every language. Write a page in German only and it is published at `/de/...` and nowhere else. Leave an English page untranslated and nothing appears under `/de/` for it.

Pages that are translations of each other are **linked**. Linked pages share a `translation` key in their files, one page per language and content type:

```json
{ "slug": "uber-uns", "title": "Über uns", "translation": "about", "seo": {}, "sections": [] }
```

You rarely write the key by hand. In the editor, open a page and look at **Translations** on the Page tab:

- **Add translation** copies the page to the other language as a draft, with the title and address you give it, and links the two.
- **Link existing…** links the page to one that already exists in the other language.
- **Unlink this page from its translations** takes it out of the set. The others stay linked to each other.

The home page, the 404 page and singles are linked by their file: `content/de/pages/index.json` is the German home page. Listing pages of a content type are linked by type.

Renaming a page keeps its links: the key is not the slug.

## The language switcher

The switcher in the header lists every language whose home page is published. From a page with a linked translation it goes to the translation; from any other page, to that language's home page.

It is **off** until you turn it on under Site settings → **Language switcher**. Off hides the switcher only: pages in every language are still built, reachable and in the sitemap. So you can publish a language and show the switcher once it is ready.

The editor has its own language picker above the page. It switches what you edit, the same way: to the open page's translation, or to the other language's home page.

## Site settings in each language

`content/site.de.json` holds only what German changes: the site name, the header links and buttons, the footer's texts, links and columns, the SEO title template and description, the share image, structured data, the logo's alt text, and the cookie banner's texts. Everything else (layout, colours, analytics, cookie mode, indexing, the switcher) is one setting for every language. In the editor, settings opened in German save their texts to `site.de.json`, and a change to a shared setting is refused with a note to make it in the site's own language. Design is shared outright.

The editor writes only what differs from the site's own language; going back to the same text removes it again.

## Theme texts

Buttons and labels the theme draws itself (Skip to content, Previous, Next, Back to top, the switcher's label) come from `src/i18n/<language>.json`. A text a language lacks comes from `en.json`; `astro dev` names each missing one once. These are not content: change them in the file, not in the editor.

> **Not translated yet:** the mobile menu's Menu and Close label is still English in every language.

## What gets published

- A draft page is left out of the build in every language, as before.
- A language whose home page is a draft is not published, and the switcher does not offer it.
- A content type's listing page appears in another language once that language has an entry of the type, or its own listing page.
- The 404 page is the site's own language's: a static host serves one. The German 404 file is kept for later.

## Search engines

Each page carries `<html lang>` in its language. Linked pages list each other with `hreflang` tags, plus `x-default` on the site's own language's page; a page in one language gets none.

### The sitemap

`astro.config.ts` is yours, so the commands never change it. To list each page's translations in `sitemap.xml` too, pass the alternates to the sitemap:

```ts
import { createSitemapAlternates, createSitemapFilter } from './src/lib/sitemap'

sitemap({ filter: createSitemapFilter(routes), ...createSitemapAlternates(contentModel, routes, content.site.url) })
```

A site made from the 1.27 starter has the line already.

## The hosted editor

The hosted editor draws and edits every language. In pull request mode each language's edits get their own branch and pull request: `bearminion/page/de/about`, `bearminion/site-de`. Adding or linking a translation touches pages in two languages, so it goes in one commit, in the `bearminion/translations` pull request. A translation is listed in the editor once that pull request is merged.

## Upgrading

```sh
npx bearminion add locale --files-only
```

It brings the starter's files that publish more than one language up to this release: the route, the content readers, the header and footer, SEO, the switcher, and the theme texts. Files you changed stop it, as with every `add`. With no language added, the site builds exactly the same pages as before. Then add a language with `npx bearminion add locale <code>`, and the sitemap line above.

`astro dev` and `astro build` say when the model declares languages but the site's files are older.

## Not yet

- Every language under its own prefix, the site's own included (`/en/about`).
- A domain per language.
- Sending visitors to their browser's language.
