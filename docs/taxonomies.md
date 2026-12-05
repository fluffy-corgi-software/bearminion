---
title: Taxonomies
description: "File entries under categories and tags: declare a taxonomy, bind it to content types, how terms and an entry's terms are stored, hierarchy, and what the build checks."
---

A taxonomy is a list of terms that entries are filed under: categories, tags, topics, regions. You declare it once and bind it to the content types that use it. Editors manage the terms themselves; an entry stores only the keys of its terms, so renaming a term never touches an entry.

Two kinds:

- **Flat**, like tags: a plain list.
- **Hierarchical**, like categories: a term may sit under a parent term (Theatre under Culture).

If your site has no categories or tags, skip this page. Nothing here is on until you declare a taxonomy, and a site without one builds exactly as before.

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
| `archive` | The address segment of the taxonomy's archive pages under the type's listing. Needs `listing` | None: the terms have no pages |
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

**Parents.** A parent must be a term of the same taxonomy, and the chain of parents must end: a term inside its own child is refused, with the terms of the loop named.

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

## Editing terms and an entry's terms

Through the editor API (see [the dev API](dev-api.md)), locally and in the [hosted editor](hosted-editor.md) alike:

- **Terms** are created, edited, re-keyed and deleted per taxonomy. Changing a term's title or description never touches an entry.
- **A term in use is never deleted or re-keyed.** The editor answers with how many pages and entries use it and names them, so you can move them to another term first. A term with terms under it is not deleted or re-keyed either.
- **An entry's terms are checked when it is saved:** the taxonomy must be bound to its type, each slug must be a term, and a binding without `multiple` takes one. `required` is checked when the entry is published, so a new entry can start as a draft without a term. Terms an entry already had are kept as they are, so an entry written before a config change still saves.
- Home, 404, singles and listing pages are documents of their own and are not filed under taxonomies.
- **Pull-request mode** (hosted editor, `mode: 'pr'`): each term gets its own pull request, `bearminion/term/<taxonomy>/<slug>` (another language: `bearminion/term/<code>/<taxonomy>/<slug>`). The count of entries using a term covers what is merged; edits still waiting in open pull requests are not counted, and the editor says so.

## Languages

On a site with [locales](locales.md), every other language has its own terms in `content/<code>/taxonomies/<id>/`, with its own slugs: the German Theatre can be `theater`. Link a term to its translations with a shared `translation` key, as pages are linked; one term per key in each language. A language's entries name that language's term slugs, so an entry's translation starts without terms: whoever translates it files it under that language's terms.

## In themes

`loadContent()` returns the terms of each taxonomy under `terms`, by taxonomy id; with locales each language has its own under `localized`. In Astro's content collections (`contentCollections()`), the terms of a taxonomy are the collection `termsCollection('<id>')`, entry id = slug: `bm-terms-<id>`, and `bm-<code>-terms-<id>` for another language.

```ts
import { resolveTaxonomies, termsCollection } from 'bearminion'

const categories = resolveTaxonomies(contentModel).get('categories')
const terms = await getCollection(termsCollection('categories'))
```
