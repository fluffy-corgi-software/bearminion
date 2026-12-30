---
title: Content types
description: "Declare a blog, a news list or a fixed page in the content model: entries with their own fields, a sort order, a paginated listing page, and how to bring a site made before 1.21 up to it."
---

A content type is a kind of document your site has. Three are built in and need nothing from you: the **home page**, the **404 page** and **pages**. Declare more when some of your content is a list of alike things: posts, news, case studies, team members. You get a folder of JSON files, a list in the editor, an address for each entry and, if you want one, a listing page with pagination.

If all you have is pages, skip this page. Nothing here is on until you declare a type.

A new site starts with pages only.

## Add a type

```sh
npx bearminion add type
```

In a terminal it asks what the type is: its id (`news`, `case-studies`), whether it has many entries or is one page at a fixed address, the address, its fields, a listing page and the order of entries. Each field is one of the controls the editor draws: text, a paragraph, a date, a number, a switch, a choice from a list, an image, or a list of words. Then it writes the type and tells you where to find it in the editor.

For a blog, skip the questions:

```sh
npx bearminion add blog
```

That is `add type` with a ready answer: posts at `/blog/<slug>` with a date, an excerpt, a cover and a draft switch, newest first, listed at `/blog`, ten to a page. A new post starts with a Text section, when your site has one: the post's title and date are drawn above it already. Then open the editor and write the first post under Pages, Blog, New entry.

Scripts and assistants pass flags instead of answering. Any of them turns the questions off:

```sh
npx bearminion add type case-studies \
  --field client:text --field year:number --field 'level?:choice=small|large' --field tags:list \
  --sort year:desc --listing 6
npx bearminion add type about --kind single --field 'intro?:long-text'
```

A field is `name:kind`; `name?:kind` makes it optional, and a choice lists its options after `=`. A switch and a list always have a value (off, empty), and an image is always optional. `--listing none` leaves the listing page out. `--dry-run` shows the type's file without writing it.

The command checks the type the way `astro dev` would (the id, the address, the sort field) and that no page or other type already has the address, before it writes anything. It also brings the site's own files up to the ones that publish types, as in [Upgrading from 1.20](#upgrading-from-120).

## Where types live

Each type is its own file in `src/lib/types/`, and `src/lib/types/index.ts` gathers them. `add type` writes both and, the first time, passes them to the content model with one line:

```ts
// src/lib/types/blog.ts
import { imageSchema, multi } from 'bearminion'
import { z } from 'zod'

export const blog = multi({
  path: '/blog/{slug}',
  fields: z.object({
    date: z.iso.date(),
    excerpt: z.string().max(200).optional(),
    cover: imageSchema.optional(),
    draft: z.boolean().default(false),
  }),
  template: ['text'],
  sort: { by: 'date', order: 'desc' },
  listing: { perPage: 10 },
})

// src/lib/types/index.ts
import { defineTypes } from 'bearminion'
import { blog } from './blog'

export const siteTypes = defineTypes({
  blog,
})

// src/lib/content-model.ts
import { siteTypes } from './types'

export const contentModel = {
  sections: sectionDefinitions,
  site: siteDefinition,
  types: siteTypes,
  // ...
}
```

The type files are yours: change a field, add `sections: ['text', 'media', 'cta']`, or write a new one by hand and add it to the index. The command only ever adds a file and a line to the index. A content model that declares `types` some other way (`types: defineTypes({ ... })` written in place) is left alone, and the command prints the line that joins the two. The options below are the same wherever a type is declared.

That is the whole setup. There is no route file to add: the starter's one route draws every address. A mistake in the config (a clashing address, a sort field that does not exist) stops `astro dev` and `astro build` with the type and the option to fix.

## Many entries: `multi()`

| Option | What it does | Default |
| --- | --- | --- |
| `path` | Where an entry is served: one segment, then `{slug}` | `/<id>/{slug}` |
| `label` | The name in the editor | The id with a capital letter |
| `fields` | A `z.object({...})` of fields every entry has besides its title, SEO and sections | None |
| `sections` | The section types an entry may use | Every section |
| `template` | The sections a new entry starts with, in order | One Hero, or the first section allowed |
| `sort` | `{ by, order }`: `by` is `title` or a field, `order` is `asc` or `desc` | Title, A to Z |
| `listing` | `false`, or `{ slug, perPage }` for a page that lists the entries | `false` |
| `rename` | Allow changing an entry's slug | `true` |
| `delete` | Allow deleting entries | `true` |
| `taxonomies` | The [taxonomies](taxonomies.md) the entries are filed under, each with how this type uses it | None |
| `locales` | The type's addresses in another [language](locales.md#translated-addresses) | The same segments as the site's language |

An entry is a page with `fields` added: the same title, SEO and sections, in `content/<id>/<slug>.json`.

**Template.** `template: ['text', 'cta']` starts every new entry with those sections, each with the defaults it has under Add section. It lists section types only, so a change to a section's defaults reaches the next entry by itself. The names must be sections the site defines, and allowed by `sections`; anything else stops the site from loading and names the type and the section. `template: []` starts an entry with none. Leave Hero out of a type whose entries show the starter's entry header: both draw a main heading (`h1`). Duplicate ignores it and copies the original's sections, and entries you already have never change.

**Sorting.** Sort by any field that every entry has: a date, a string, a number, a boolean or an enum. An optional field cannot be the sort field, because some entries would have no place in the order; the config says so. Entries with the same value are ordered by slug, so the order is the same on every build. Text is ordered in the site's language (Site settings, Language).

**Drafts.** Give the type a `draft: z.boolean().default(false)` field. The editor shows it as the same Status control a page has (Published / Draft), and "Start as a draft" on a new entry sets it. A copy starts with it on, whether it is a duplicate or a translation. An entry with it on shows in `astro dev` and in the editor, and is left out of the build, the listing and the sitemap.

**The built-in `pages` type** can be tuned the same way (`pages: multi({ sections: [...] })`), except for its `path` and a listing. It cannot be removed.

## One document at a fixed address: `single()`

`single({ path: '/about' })` is one document that always exists at one address. Editors change its content; nobody can rename or delete it. It takes `label`, `fields`, `sections` and `locales` like a type with entries, and is stored in `content/singles/<id>.json`. Until it is saved once it shows its label and no sections. In the site's own language it is always published; in another [language](locales.md#what-gets-published) it has a status, like a page.

The home page and the 404 page are singles that every site has. They stay in `content/pages/index.json` and `content/pages/404.json`.

## The listing page

`listing: {}` turns it on. `slug` is its address (default: the first segment of `path`, so `/blog`), and `perPage` is how many entries one page shows (1 to 100, default 10).

- Page 1 is at `/blog`, later pages at `/blog/page/2`, `/blog/page/3`.
- The listing has a document of its own, `content/<id>/_listing.json`: a title, an optional description, SEO and sections, edited in the editor like a page. The page shows the title, the description under it (nothing when it is empty), the list, the page numbers, and then the sections, on page 1 only. **Changed in 1.28:** the sections used to come above the list and hide the title; a listing with a hero section shows it under the list once `[...slug].astro` is updated (`npx bearminion add taxonomy --files-only`, or any `add` that updates the route file).
- Each page has its own title ("Blog - Page 2") and its own canonical address, and is in the sitemap unless the listing is set to noindex.
- A type with no entries still has page 1, with an empty state.

The starter draws the list with two files that are yours: `src/components/organisms/EntryList.astro` (the first entry of page 1 as a large tile, then a row per entry: the title, plus `date`, `excerpt` and `cover` when the type has fields by those names) and `Pagination.astro`. A type with other fields: change `EntryList.astro`.

An entry's own page gets two more, also yours: `EntryHeader.astro` above its sections (a link back to the listing, the date, the title, the excerpt, the cover, and the categories and tags it is filed under, each a link to its archive) and `EntryNav.astro` under them (the previous and the next entry in the listing's order). The route reads them with `entryContext(contentModel, content, route)` in a build and `getEntryContext(route)` in the hosted editor, and adds a `BreadcrumbList` to the page's JSON-LD. Pages, singles and listing pages get neither. Sites made before 1.28 get these files with `npx bearminion add taxonomy --files-only` (or any `add` that updates `[...slug].astro`).

### Trailing slashes

A site's addresses take one form, chosen with `build.format` in `astro.config.ts`: `'directory'` (Astro's default) writes `about/index.html`, so the page is `/about/`; `'file'` writes `about.html`, so it is `/about`. `trailingSlash: 'always'` or `'never'` sets the form too, but then Astro's dev server answers the other form with a 404, and with `'always'` that includes the Contact form's `/api/contact`: leave it at `'ignore'` and choose with `build.format`.

Everything the site draws follows that form: list items and page numbers (`route.entries`, `route.pagination`), an archive's parents (`route.ancestors`), an entry's listing, previous, next and terms (`entryContext`), the language switcher (`routeAlternates`), `hreflang` (`hreflangLinks`), `sitemap.xml`, and in the starter the canonical URL, the breadcrumbs and every link typed in the editor. A link typed as `/about` or `/about/` is drawn in the site's form, so it costs no redirect; the content keeps what was typed. A theme does the same with `publicPath(href)` from `bearminion`, and `renderRichText(text, { href: publicPath })` for links in text. Links to other sites, anchors (`/#faq`), files (`/menu.pdf`) and the not-found page (`/404`, written as `404.html` in both forms) are left as they are. The editor shows addresses in the same form: a list's URL column and the SEO card's search result. `route.path` has no trailing slash in either form: it is how a route is looked up.

## Addresses that are taken

Every address belongs to one document. So:

- A page cannot be called like a type's first segment, a listing or a single (`blog`, `about`).
- An entry cannot be called `page` when its listing's page numbers live at `/blog/page/2`.
- Two types cannot share a segment.

The editor refuses these when a page or entry is created or renamed. Files made by hand that clash stop the build with both documents named.

## In the editor

Each type has its own list under Pages, with a form behind **New**. A title is enough: the sections come from the type's `template` (its **Template** field offers a single section instead), and a required date starts as today. The type's fields are edited in a Fields group, the section picker offers only the sections the type allows, and listing pages and singles are edited like pages. See [The editor](editor.md).

## Types and Markdown collections

They solve different problems. A **content type** is for content that starts in BearMinion: JSON files, built from your sections, with a list and a form in the editor. A [Markdown collection](collections.md) is for an Astro collection you already have: Markdown files edited in place. A type and an Astro collection of your own cannot share a name, because each type becomes an Astro collection named by its id.

## The sitemap

The starter's `astro.config.ts` builds the sitemap from the site's routes, so entries and listing pages are in it:

```ts
import { siteRoutes } from 'bearminion'

const content = loadContent(contentDir, contentModel, { tolerateOrphans: true })
const routes = siteRoutes(contentModel, content, { locale: content.site.lang ?? 'en' })

sitemap({ filter: createSitemapFilter(routes) })
```

A config from before 1.21 passes `content.pages` there. It still works, and it leaves everything that is not a page out of the sitemap.

## Upgrading from 1.20

Updating the package changes nothing on a site that declares no types: the same pages, the same HTML, with the files you have.

`npx bearminion add type` brings the site's own files up to date before it declares the type. To declare types by hand on a site made before 1.21, bring the files up to date first:

```sh
npx bearminion add type --files-only --dry-run
npx bearminion add type --files-only
```

It updates the page route, `src/content.config.ts`, `src/lib/content.ts` and `src/lib/sitemap.ts`, and adds the two listing components. Files you did not change are replaced; a file you changed stops the command, and `--diff` shows how it differs. Your `astro.config.ts` is never edited: change the sitemap lines above by hand. More in [the CLI](cli.md#update-a-site-for-content-types).

If you declare a type without doing this, `astro build` stops and lists the addresses it could not write, and `astro dev` warns. It never builds a site that silently lacks its posts.

**"Set as home page" is gone.** The home page is a fixed page now, not a page promoted from the list. Your content is untouched: `content/pages/index.json` is still the home page. To change what visitors see first, edit its sections. To put another page's content there, swap the two files in git and set each file's `slug`.

## Limits

- An entry's address is one segment after the type's (`/blog/first-post`). Nested addresses are not supported, for types or for pages.
- There is no tag, author or archive page, and no RSS feed yet.
- While a type has no entries, Astro prints `The collection "blog" does not exist or is empty` during a build. It is a notice, not an error: the listing is built with its empty state.
- The live preview of a listing page redraws its sections; the list of entries updates on save.
