---
title: Taxonomies
description: "File entries under categories and tags: declare a taxonomy, bind it to content types, how terms and an entry's terms are stored, hierarchy, and what the build checks."
---

A taxonomy is a list of terms that entries are filed under: categories, tags, topics, regions. You declare it once and bind it to the content types that use it. Editors manage the terms themselves; an entry stores only the slugs of its terms, so renaming a term never touches an entry.

Two kinds:

- **Flat**, like tags: a plain list.
- **Hierarchical**, like categories: a term may sit under a parent term (Theatre under Culture).

If your site has no categories or tags, skip this page. Nothing here is on until you declare a taxonomy, and a site without one builds exactly as before.

## Quick start

```sh
npx bearminion add taxonomy categories --hierarchical --to blog --archive category
npx bearminion add taxonomy tags --to blog --multiple
```

That writes `src/lib/taxonomies/categories.ts` and `tags.ts`, binds both to the blog, and passes them to the content model. Start the site, add terms under **Taxonomies** in the editor, and file posts from their Page tab. The rest of this page is what those commands write, and what you can change by hand. More in [the CLI](cli.md#add-a-taxonomy).

## Declare a taxonomy

In `src/lib/content-model.ts`:

```ts
import { defineTaxonomies, taxonomy } from 'bearminion'

export const contentModel = {
  // sections, site, types, ...
  taxonomies: defineTaxonomies({
    categories: taxonomy({ label: 'Categories', hierarchical: true }),
    tags: taxonomy({ label: 'Tags' }),
  }),
}
```

| Option | What it does | Default |
| --- | --- | --- |
| `label` | The name in the editor | The id with a capital letter |
| `hierarchical` | Terms may have a parent term | `false` |

An id is lowercase kebab-case. `site`, `page`, `pages`, `term`, `terms`, `edits`, `uploads`, `translations` and `listing` are taken.

## Bind it to a type

A taxonomy does nothing until a type uses it. Add `taxonomies` to the type's options, in its file in `src/lib/types/`:

```ts
export const blog = multi({
  path: '/blog/{slug}',
  listing: {},
  taxonomies: {
    categories: { required: true },
    tags: { multiple: true },
  },
})
```

| Option | What it does | Default |
| --- | --- | --- |
| `required` | Every entry must have a term of this taxonomy. The editor checks it when saving; a build never fails on it | `false` |
| `multiple` | An entry may have several terms | `false`: one at most |
| `archive` | The address segment of the taxonomy's [archive pages](#archive-pages) under the type's listing. Needs `listing` | None: the terms have no pages |
| `noindex` | Keep the archive pages out of search engines and the sitemap. Needs `archive` | `false` |

- One taxonomy can serve several types. Its terms are shared: the Theatre category of the blog is the Theatre category of the news.
- The built-in `pages` type can bind taxonomies too (`pages: multi({ taxonomies: { tags: {} } })`), but without `archive`: it has no listing.
- A single cannot bind a taxonomy: it is one document, so there is nothing to file.

The config is checked when the site starts. A binding that names a taxonomy the model does not declare, an `archive` on a type without a listing, two taxonomies with the same `archive`, or `noindex` without `archive` stop it with a message naming the type and the option.

## Where terms live

Each term is a small JSON file of its own, named by its slug:

```text
content/
  taxonomies/
    categories/
      culture.json
      theatre.json
    tags/
      premiere.json
```

```json
{
  "slug": "theatre",
  "title": "Theatre",
  "parent": "culture"
}
```

| Key | What it is |
| --- | --- |
| `slug` | The term's key. Entries store it, so it does not change when the title does |
| `title` | The name shown to visitors and in the editor |
| `description` | Optional text about the term |
| `parent` | The slug of the parent term. Hierarchical taxonomies only |
| `translation` | Optional key shared with the same term in other languages |
| `seo` | Optional title, description and `noindex`, like a page's |

A taxonomy without terms has no folder yet. That is an empty taxonomy, not an error.

**Parents.** A parent must be a term of the same taxonomy, and the chain of parents must end: a term inside its own child is refused, with the terms of the loop named. A hierarchical taxonomy has **at most three levels** (Culture > Theatre > Opera), and its terms cannot take the slug `page`, the stem of an archive's page numbers. Slugs are unique in the whole taxonomy, not per level, so an entry names a term by its slug alone.

## An entry's terms

An entry (or a page, when `pages` binds a taxonomy) keeps the slugs of its terms in `terms`, by taxonomy:

```json
{
  "slug": "opening-night",
  "title": "Opening night",
  "terms": {
    "categories": ["theatre"],
    "tags": ["premiere", "family"]
  }
}
```

`terms` is optional, so every file written before taxonomies stays valid. A slug may appear once per taxonomy.

**What the build checks.** A file that is not valid JSON, a term that fails its schema, two terms with the same slug, a parent loop, or two terms sharing a translation key stop the build with the file named. Problems that depend on the config only warn, and the build carries on:

- a taxonomy the entry's type does not bind (it was unbound later, or the file was written by hand);
- a slug that is not a term of the taxonomy;
- several terms where the binding allows one.

Unbinding a taxonomy from a type therefore never breaks a build: the entries keep their `terms` until someone removes them.

## Archive pages

Give a binding an `archive` and each term gets pages of its own under the type's listing:

```ts
taxonomies: {
  categories: { archive: 'category' }, // /blog/category/culture/theatre
  tags: { multiple: true, archive: 'tag', noindex: true }, // /blog/tag/premiere, kept out of search engines
}
```

| Address | What it shows |
| --- | --- |
| `/blog/category/culture` | The entries filed under Culture, and under the terms below it, in the listing's order |
| `/blog/category/culture/theatre` | Theatre, which sits under Culture: a term's address is its whole path, top term first |
| `/blog/category/culture/theatre/page/2` | Later pages, as many entries a page as the listing |

- **The whole path.** Theatre under Culture is at `/blog/category/culture/theatre`, never at `/blog/category/theatre`; Culture's archive lists Theatre's entries too. A flat taxonomy's terms have one key in their address (`/blog/tag/premiere`). Because a new parent would move the addresses of a term and every term under it, **a term cannot change its parent while entries use it or a term below it**: the editor names them, as it does for a delete.
- **Only terms with entries.** A term no published entry uses has no archive page, so search engines never find an empty one. In `astro dev` drafts count, as they do in listings.
- **Indexed by default**, like a listing. `noindex: true` on the binding keeps every archive of that taxonomy out of search engines and the sitemap; the term's own SEO switch does it for one term. A later page's title gets " - Page 2", as listing pages do.
- **The segment is the type's.** `category` cannot be the slug of an entry of that type: `/blog/category` would read as the start of an archive address.
- **Languages.** Another language's archives are under its prefix, with its own term slugs: `/de/blog/category/theater`. The segment is shared by every language. Terms linked with a translation key link their archives in the language switcher and `hreflang`.
- **The archive template.** Every taxonomy has one: `content/taxonomies/<id>/_archive.json` (per language under `content/<code>/…`), with sections and SEO shared by the archives of all its terms. Its sections are edited on any term's archive page (the Page tab's **Shared sections**) and drawn under the list, on page 1 only; its SEO, set in Settings → SEO under **Archive SEO**, gives the shared settings (title and description patterns such as `{title} – articles`, social image, JSON-LD, and `noindex` and `nofollow` for every archive of the taxonomy); a term's own SEO title and description win over the patterns, and the canonical is always each archive's own. A taxonomy whose template was never saved has no sections on its archives.
- **Indexing.** `noindex` and `nofollow` are on when the binding, the template or the term sets them.
- **Before anything is filed under a term**, its archive shows in the editor and `astro dev` with an empty list, so it can be set up. A build leaves it out (404) until a published entry uses the term.

The starter draws an archive like a listing page: the term's title as the heading, its description under it, the entries, the page numbers, then the template's sections. An entry's page shows its terms in its header, each a link to its archive (a category under others as its path, Culture › Theatre), and its JSON-LD carries breadcrumbs: an archive's are its parent terms. Taxonomies without archive pages show their terms without a link; change `EntryHeader.astro` to hide them. A theme reads it from the route:

```astro
---
// src/pages/[...slug].astro
const { route } = Astro.props
---
{route.kind === 'archive' && (
  <>
    <nav aria-label="Breadcrumb">{route.ancestors.map((parent) => <a href={parent.path}>{parent.title}</a>)}</nav>
    <h1>{route.term.title}</h1>
    <EntryList entries={route.entries} />
    <Pagination pagination={route.pagination} />
  </>
)}
```

An archive route has `kind: 'archive'`, `type`, `taxonomy`, `term`, `description` (the term's), `ancestors` (the parents, top first, each with its archive address), `path`, `page` (the term as a page, for the layout's title and SEO), `entries` and `pagination`, the same as a listing's. Every listed entry carries its `terms`, so a card can show its categories. `archivePath(type, segment, termPath(terms, slug), page)` builds an address; `termPath` gives a term's keys from the top term down.

### Updating a site made before 1.28

Archives need the 1.28 versions of the site's route and list files: `src/pages/[...slug].astro`, `src/lib/content.ts`, `src/components/organisms/EntryList.astro`, the new `EntryHeader.astro` and `EntryNav.astro`, and the theme's texts `src/i18n/en.json`, with what they import (`Base.astro`, `Seo.astro`, `Pagination.astro` and, on a site older than 1.27, the header and footer). `npx bearminion add taxonomy` brings them up to date before it declares anything, and `npx bearminion add taxonomy --files-only` does that alone; a file you changed stops it, and `--diff` shows how. A site with an older route file and a binding with `archive` gets a warning from `astro dev`, and `astro build` stops with the same message, so archive pages are never published blank. Taxonomies without archives need no file changes.

## Editing terms and an entry's terms

Through the editor API (see [the dev API](dev-api.md)), locally and in the [hosted editor](hosted-editor.md) alike:

- **Terms** are created, edited, given a new slug and deleted per taxonomy. Changing a term's title or description never touches an entry.
- **Tags from an entry.** In a flat taxonomy, a term can also be typed in an entry's picker: it is written with the entry, in the same save (one commit, one pull request). Hierarchical taxonomies are added to only on their own screen.
- **A term in use is never deleted, given a new slug or moved to another parent.** The editor answers with how many pages and entries use it (for a move, it or a term below it) and names them, so you can file them under another term first. A term with terms under it is not deleted or given a new slug either.
- **SEO and translations.** A term with an archive page is edited on it (its Page tab); one without, and a new term, on a screen of its own. Where the taxonomy has archive pages the term has every SEO setting a page has, for all of the term's archive pages: SEO title, description (empty: the term's description), canonical, OG image, noindex, nofollow and JSON-LD. What the term sets wins over the archive template. On a site with more than one language it has the Translations card that pages have: the term in each other language, add a translation, link one that exists, or unlink. The card writes the `translation` key both terms share; on the term's archive page the card is under the sections, as on every page. The API is `/translations` with `taxonomy` and `slug` in place of `type`.
- **An entry's terms are checked when it is saved:** the taxonomy must be bound to its type, each slug must be a term, and a binding without `multiple` takes one. `required` is checked when the entry is published, so a new entry can start as a draft without a term. Terms an entry already had are kept as they are, so an entry written before a config change still saves.
- Home, 404, singles and listing pages are documents of their own and are not filed under taxonomies.
- **Pull-request mode** (hosted editor, `mode: 'pr'`): each term gets its own pull request, `bearminion/term/<taxonomy>/<slug>` (another language: `bearminion/term/<code>/<taxonomy>/<slug>`). The count of entries using a term covers what is merged; edits still waiting in open pull requests are not counted, and the editor says so. A term created this way is not listed, and cannot be picked in an entry, until its pull request is merged: the lists read the base branch, as the page list does.

## Languages

On a site with [locales](locales.md), every other language has its own terms in `content/<code>/taxonomies/<id>/`, with its own slugs: the German Theatre can be `theater`. Link a term to its translations with a shared `translation` key, as pages are linked; one term per key in each language. A language's entries name that language's term slugs, so an entry's translation starts without terms: whoever translates it files it under that language's terms.

## In themes

`getContent()` in the starter and `loadContent()` return the terms of each taxonomy under `terms`, by taxonomy id; with locales each language has its own under `localized`. In Astro's content collections (`contentCollections()`), the terms of a taxonomy are the collection `termsCollection('<id>')`, entry id = slug: `bm-terms-<id>`, and `bm-<code>-terms-<id>` for another language.

```ts
import { resolveTaxonomies, termsCollection } from 'bearminion'

const categories = resolveTaxonomies(contentModel).get('categories')
const terms = await getCollection(termsCollection('categories'))
```

To show an entry's categories on its page, look its slugs up in those terms. With archives, `archivePath()` gives each a link.
