---
title: Dev API
description: "The localhost HTTP API the BearMinion editor uses during astro dev, with every route and curl examples."
---

The localhost HTTP API the editor talks to during `astro dev`. Every route is validated against the site's schemas and refuses non-local requests.

Base path: `/__bearminion/api`. Only loopback clients are accepted. `Host` must be `localhost`, `127.0.0.1`, or `::1`. If `Origin` is present, its host must be one of those too. If the browser sends `Sec-Fetch-Site`, it must be `same-origin` or `none`, which also stops a no-cors GET from another site (it carries no `Origin`). The TCP peer must be loopback (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`). Anything else is `403` and the handler does not read or write files.

Slugs are lowercase kebab-case. Encoded `..`, slashes, and backslashes are rejected. Upload filenames are reduced to a safe stem, then stored with a random suffix and an extension taken from the sniffed image type.

JSON bodies are limited to 1MB. Images are limited to `maxImageBytes` (5MB by default) and must be png, jpeg, webp, gif, or avif, with a matching `Content-Type` and file signature. Videos are limited to `maxVideoBytes` (50MB by default) and must be mp4, webm, mov or ogv, checked the same way. `GET /images` also returns `limits`: `{ maxBytes, convert }`, the size limit and the `imageConvert` rules, which the editor applies in the browser before it uploads.

Every write is checked with the Zod schemas first. A failure is `400`:

```json
{
  "error": "validation",
  "message": "The document failed schema validation.",
  "issues": [{ "path": "url", "message": "Invalid URL" }]
}
```

`POST /save` validates the page and the site in one request and returns the issues of both, each with `"file": "page"` or `"file": "site"` so a path such as `title` can be told apart. The other write routes leave `file` out.

The file on disk is left unchanged. Successful JSON writes use a temp file in the same directory, then `rename`. The temp name does not end in `.json`. The file is 2-space JSON, object keys sorted, with a trailing newline. Schema defaults such as `seo.noindex: false` are written out.

After a content JSON file changes, the dev server invalidates its module graph, sends Astro's `astro:content-changed` event (so `getStaticPaths` runs again), and asks the editor to reload. The editor reloads when the draft is clean. When it is dirty, the editor asks to save and reload, discard, or cancel. Page data is read with `fs`, so a normal module HMR update would not see it. Uploading an image does not reload the page by itself, so the unsaved draft stays put. The preview renders that file immediately. If Vite reloads anyway, the stored draft is offered again from `localStorage`.

On a site with locales, every route takes `?locale=<code>` to edit another language: its documents are read and written under `content/<code>/`, the addresses in the answers carry its prefix (`/de/uber-uns`), and `/site` reads and writes `site.json` with `site.<code>.json` laid over it (only the texts and links that differ are written; a change to a shared setting is a validation error). Without it, or with the site's own language, every route answers as before. An unknown code is `400` `unknown_locale`.

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| `GET` | `/schema` | | `{ sectionOptions, siteOptions, siteLimits, theme, contentCounts, sectionForms, … }`. `sectionForms` maps a section type to the form handler it posts to (its `form` option) |
| `GET` | `/forms` | | `{ enabled, handlers: { contact: { file } } }`. For each handler a section names, the file in `src/forms` (relative to the project) or `null` while it does not exist. Read on every call. `enabled` is `false` when the `forms` option is `false` |
| `POST` | `/save` | `{ page?: { type?, from?, redirect?, listing?, archive?, newTerms?, document }, site? }` | `{ page?, site? }` as stored. Validates everything, then writes in one store `apply`. `from` is the stored slug; a different `document.slug` renames the page, and `redirect: true` then sends the old address to the new one (ignored for a draft). No page can be renamed to `index`: the home page is a fixed document (`409` `reserved_slug`). Documents may carry `schemaVersion`; they are upgraded like a read. |
| `GET` | `/site` | | The site document |
| `PUT` | `/site` | `site.json` | The saved site document |
| `GET` | `/pages` | | `{ pages: [{ slug, title, file, anchors, translations? }], singles? }`. On a site with locales, `translations` gives each other language the title of the page's translation there, or `null`. `singles`, in a language other than the site's own, names the declared singles that are not published there: `{ about: 'draft', team: 'missing' }`, `missing` when nobody has written it |
| `POST` | `/preview` | `{ page, type?, motion? }` | `{ html }`. Validates the draft and renders it. Does not write. |
| `POST` | `/pages` | `{ slug, title, template?, status? }` | `201` and the new page. `status: 'draft'` starts it as a draft |
| `GET` | `/pages/:slug` | | The page document |
| `PUT` | `/pages/:slug` | Full page JSON. `slug` must match the URL | The saved page |
| `DELETE` | `/pages/:slug?redirect=` | | `{ deleted: true, slug }`. With `redirect` (an address on the site or a whole URL) the page's address leads there, written with the delete; an address that cannot be used is a `400` on the path `redirect`, and nothing is deleted |
| `POST` | `/pages/:slug/rename` | `{ slug, redirect? }` | The renamed page. Refuses `index`. |
| `GET` | `/document?path=/blog/first-post` | | `{ type, kind, slug, document }` for the address: `kind` is `entry`, `single`, `listing` (then also `page`, the page number) or `archive`, a term's archive: its `document` is the taxonomy's archive template. The home and 404 pages answer as entries of `pages`. `404` when nothing lives there |
| `GET` | `/types` | | `{ types: [{ id, kind, label, path, builtIn, fields, sections, … }] }`: the home page, the 404 page, `pages`, and every type the site declares. A `multi` type also has `sort`, `listing` (`{ slug, perPage, path }` or `null`), `rename`, `delete` and `taxonomies` (its bindings: `[{ taxonomy, required, multiple, archive, noindex }]`) and, on a site with locales, `locales`: its addresses in each other language, `{ <code>: { path, listing: { slug, path } | null, archives: { <taxonomy>: <segment> } } }`, translated where the type's `locales` option says. `fields` describes the type's own fields as JSON Schema, one per key |
| `GET` | `/types/:id/entries` | | `{ entries: [{ slug, title, file, path, sortValue?, anchors, translations? }] }` in the type's sort order, `translations` as in `/pages`. Empty when the type has no entries yet |
| `POST` | `/types/:id/entries` | `{ slug, title, template?, fields?, status? }` | `201` and the new entry. Without `template` it starts with the sections of the type's own [`template`](content-types.md#many-entries-multi), when it declares one. `status: 'draft'` starts it as a draft, in the type's own `draft` field when it has one. A required field that is missing is a validation error |
| `GET` `PUT` `DELETE` | `/types/:id/entries/:slug` | Full entry JSON on `PUT`: a page plus `fields` | The entry, the saved entry, or `{ deleted: true, slug }`. `DELETE` takes `?redirect=` as for pages |
| `POST` | `/types/:id/entries/:slug/rename` | `{ slug, redirect? }` | The renamed entry |
| `GET` `PUT` | `/types/:id/listing` | `{ title, seo, sections }` | The type's listing page document. Until it is saved once, `GET` answers a default with the type's label and no sections |
| `GET` `PUT` | `/types/:id/document` | Full page JSON. `slug` must stay what it is | The document of a single: `home`, `not-found`, or one the site declares. A declared single answers an empty default until its first save |
| `GET` | `/translations?type=&slug=` | | `{ type, key, locales: [{ locale, current, linked, slug, title, path, draft }], candidates }`: the document in every language, and per other language its entries of the type that no translation claims (no key, or a key no other document holds). `404` on a site in one language |
| `POST` | `/translations` | `{ type?, slug?, locale, newSlug?, title? }` | `201` `{ locale, slug, key?, path }`. Copies the document to `locale` as a draft (its `status`, or the type's own `draft` field) and links the two (the home page, the 404 page and singles by file). `409` when it has a translation there already |
| `POST` | `/translations/link` | `{ type?, slug, locale, other }` | `{ key, linked }`. Links the entry to `other` in `locale`; `409` when another entry already holds the link |
| `POST` | `/translations/unlink` | `{ type?, slug, locale? }` | `{ unlinked }`. Removes the `translation` key of the entry `slug`, in `locale` when given (a translation's row) or the locale edited |
| `GET` `POST` | `/translations?taxonomy=&slug=` and the three above with `{ taxonomy, slug, … }` | | The same for a term of `taxonomy`: `{ taxonomy, key, locales, candidates }`, where `path` is the term's archive (`null` when no type gives the taxonomy archives) and `draft` is always `false`. A new translation starts at the top level of that language's terms, since its parent is a term of that language. `type` and `taxonomy` together are a `400` |
| `GET` | `/taxonomies` | | `{ taxonomies: [{ id, label, hierarchical, types: [{ type, label, required, multiple, archive, noindex }] }] }`: each [taxonomy](taxonomies.md) and the types that bind it. Empty on a site without taxonomies |
| `GET` | `/taxonomies/:id/terms` | | `{ terms: [{ slug, title, description?, parent?, translation?, seo?, used, translations? }], pendingNotCounted? }`, `translations` as in `/pages` on a site with locales. `used` counts the pages and entries of this language that name the term. `pendingNotCounted: true` in pull-request mode, where edits waiting in open pull requests are not counted |
| `POST` | `/taxonomies/:id/terms` | `{ slug, title, description?, parent?, translation? }` | `201` and the new term. `parent` only on a hierarchical taxonomy, and must be a term of it with no loop |
| `GET` `PUT` | `/taxonomies/:id/terms/:slug` | Full term JSON on `PUT`. `slug` must match the URL | `{ term, used, usedBy: [{ type, slug, title }] }` (at most 20 named), or the saved term. Changing a title never touches an entry |
| `DELETE` | `/taxonomies/:id/terms/:slug` | | `{ deleted: true, slug }`. `409` `term_in_use` `{ count, usedBy, pendingNotCounted? }` while a page or entry names it, `409` `term_has_children` `{ children }` while terms sit under it |
| `POST` | `/taxonomies/:id/terms/:slug/rename` | `{ slug }` | The term under its new slug. Refused like `DELETE` while it is used or has children, since entries and children store the slug |
| `GET` `PUT` | `/taxonomies/:id/archive` | The template on `PUT`: `{ title, description?, seo, sections }` | The taxonomy's archive template (`content/taxonomies/<id>/_archive.json`), a default until it is first saved |
| `GET` | `/redirects` | | `{ redirects: [{ from, to, status?, createdAt?, updatedAt? }], issues, delivery? }`, the same list in every language. `delivery` is `ready` when Vercel answers them too, `vercel` when `bearminion add redirects` is still to run (or to run again, for the file of an earlier release), `own` when the site writes its host's file itself (`build.redirects: false`). `issues` says what stops a stored row from working (paths such as `redirects.0.to`). See [Redirects](redirects.md) |
| `POST` | `/redirects` | `{ from, to, status? }` | `201` and the whole list. A row that cannot work is a `400` on `from` or `to`. Chains are shortened. Without `status` (`301`, `302`, `307` or `308`) the row is a `301` |
| `PUT` | `/redirects?from=` | `{ from, to, status? }` | The whole list, with the row whose old address is `from` changed. Its `createdAt` stays, and its `status` when none is sent (`301`, `302`, `307` or `308`) |
| `DELETE` | `/redirects?from=` | | The whole list without the row; repeat `from` to remove several in one write. `404` when one is unknown, and nothing is removed |
| `GET` | `/collections` | | `{ collections: [{ id, label, path, rename, delete, fields }] }`. Only when the `collections` option is set. The entry routes (`/collections/:id/entries`, `/entries/:slug`, `/rename`) are in [Markdown collections](collections.md) |
| `GET` | `/images` | | `{ images: [{ filename, path, bytes?, updatedAt?, alt?, alts? }], limits }`. `alt` is the library's alt text in the request's language, absent when there is none, and `alts`, on a site with locales, the ones of every language that has one. With `?usage=1` each image also has `usages`, where the saved content uses it, and `uses`, the same places as `{ where, path?, locale?, alt? }` with their address and alt text. `updatedAt` is there locally only |
| `PUT` | `/images/:filename` | `{ alt, apply? }`: `alt` is a string for the request's language, or `{ en: '…', de: '…' }`; an empty one removes it | `{ filename, path, applied, files }`. Saves the library's alt text (`media.json`, `media.<code>.json`). With `apply: true` the same write gives it to every saved use without an alt text of its own (empty, `Image`, or the library's text of before): `applied` says where. `404` for an unknown name, `409` `usage_unknown` when a content file cannot be read, `422` when the library's file cannot |
| `POST` | `/images/replace` | `{ from, to }`, both paths like `src/assets/uploads/photo.png` | `{ from, to, usages, files, staleAlts }`. Every saved use of `from`, in every language, points at `to`, in one write. Uses without an alt text of their own (empty, `Image`, or the library's for `from`) get the library's for `to`. When it has none, the library's text for `from` is removed, except where a save refuses an empty one: `staleAlts` names those places. Nothing else in those files changes and no image is deleted. `400` `same_image`, `404` `not_found` when `to` is not there, `409` `not_used` when nothing uses `from`, `409` `usage_unknown` with `unreadable` when a content file cannot be read |
| `DELETE` | `/images/:filename` | | `{ deleted: true, filename }`. `404` for an unknown name or anything that is not a plain image file in the uploads directory. `409` `{ error: 'in_use', message, usages }` while `site.json` or a saved page points at the file; `usages` reads like `Home page › Hero` or `Site settings › brand logo`. `409` `{ error: 'usage_unknown', message, unreadable }` while a content file cannot be read, as it may use the image; `unreadable` names the files. |
| `POST` | `/images` | multipart field `file` | `201` `{ filename, path, bytes }` |
| `GET` | `/videos` | | `{ videos: [{ filename, path, url, bytes }], maxBytes }` |
| `POST` | `/videos` | multipart field `file` | `201` `{ filename, path, url, bytes }`. `url` is the address on the site, such as `/videos/demo-1a2b3c4d.mp4`, and is what a Media section's `video` field holds. `404` when the store takes no videos. |
| `DELETE` | `/videos/:filename` | | `{ deleted: true, filename }`. `409` `{ error: 'in_use', message, usages }` while saved content links the video. |
| `GET` | `/status` | | `{ version, mode, sections: [{ dir, type, label, description, installed, state? }], siteFiles? }`. `mode` is `local` (each installed section's `state` compared with this release, as `bearminion status` does: `current`, `update`, `edited`, `conflict`, or `custom` for a section not in the release; then the release's sections the site lacks, `installed: false`) or `hosted` (the registered sections only, no state). `siteFiles` (local only) is `{ total, changed: [{ path, state }] }` for the starter's files outside the sections: `changed` lists the ones that are not this release's, as `update`, `edited` or `conflict`. When the release has another `src/styles/global.css` than the site, `siteFiles.styles` is `{ path, state }` with `update` or `conflict`, and the file is not in `changed`. `problem` says why the files could not be compared, such as a `bearminion.lock.json` that cannot be read; the sections then have no `state` |
| `GET` | `/versions?cursor=` | | `{ commits: [{ sha, short, message, author, at, parent?, branch? }], cursor?, branch?, restoreCommits, undo? }`: commits that changed the content, the uploads, the videos or a collection, newest first, 30 at a time. Pass `cursor` back for older ones. `branch` on a commit means it is on an unmerged pull request (hosted, `mode: 'pr'`). `restoreCommits`: an undo makes a commit. `undo: true`: commits can be undone here. `404` `no_versions` without a repository behind the content, `409` `versions_not_repo` outside a git work tree |
| `GET` | `/versions/:sha` | | `{ commit, files: [{ path, status, from?, key?, asset? }] }`: only the files under those folders, against the first parent. `key` is the store key of a content file, `asset` marks an image or video |
| `GET` | `/versions/:sha/file?path=` | | The file's bytes at that commit (an image with its type, anything else as text). `404` when it did not exist there |
| `GET` | `/versions/:sha/undo?branch=` | | `{ commit, files: [{ path, from?, key?, asset?, title?, changes }], fingerprint }`: each change of the commit against the files as they are now. A change is `{ id, kind, label, path?, state, now?, after?, deletes?, publishes?, with?, reason? }`. `state` is `ready`, `changed` (again since the commit), `undone` or `blocked` (`reason` says why). `now` and `after` are what the file says now and after the undo. `deletes`: the undo deletes the document. `publishes`: the undo publishes the document, which is a draft now. `with`: ids of changes that belong with it. `branch` is the commit's `branch` from the list, when it has one. `404` `no_undo` when the store cannot undo |
| `POST` | `/versions/:sha/undo?branch=` | `{ changes, fingerprint }`: ids and the fingerprint from the `GET` | `201` `{ commit?, written, removed, changes }`. Takes the picked changes back in the files as they are now, in one new commit. `commit` is absent when only the files were written (local, `git` off). Nothing is written on a refusal: `409` `versions_moved` when a file changed since the `GET`, `versions_blocked` or `versions_empty` for a change that cannot be or already is undone, `versions_dirty` for uncommitted changes, `term_in_use` and `term_has_children` as for terms, and `400` `validation` with the file in each issue's `document` |
| `POST` | `/versions/:sha/restore` | `{ paths? }` | The editor no longer uses it, and it will be removed in a later minor. `201` `{ commit?, written, removed }`. Puts the commit's files (or `paths` of them) back as they were, with the images they point at that are gone since, as one new commit. `commit` is absent when only the files were written (local, `git` off). `409` `versions_dirty` when a file has uncommitted changes, `versions_empty` when nothing differs |

`POST /pages` without `template` inserts one hero section (or the first registered section) using that type's design-system defaults, including the default `variant` and `tone` from the section's options. `template` may be any registered section type (`hero`, `logoStrip`, `features`, `textImage`, `stats`, `testimonials`, `pricing`, `faq`, `cta`, `contact`), which inserts that type's defaults, or an existing page slug, which copies that page's sections. A section type wins when a slug and a type share a name. The new file is `content/pages/<slug>.json`.

`GET /schema` is read-only. It returns the same option catalog the schemas use, so an editor can build its forms without importing the package. Writes are still checked against those schemas: every variant, tone, motion flag, `yearlyDiscount`, heading `marks`, `nameMarks`, link `newTab` / `id` / `trackingId`, and `footer.badge` is accepted, and values outside the catalog are rejected. A legacy `nameEm` or heading `em` is migrated on write.

`POST /preview` returns `501` when the dev server has no preview renderer. A schema failure is `400` and the content files are left untouched. The starter's renderer is `src/lib/render-preview.ts`, loaded by the Vite SSR runner.

`POST /preview/site` takes `{ site, pathname }`, validates the draft site, and returns `{ header, footer }` HTML from the theme preview's `site` renderer, which also gets the page at `pathname` in each of the site's languages (`alternates`) for the language switcher. The editor calls it (debounced) for brand, header layout, header link and footer layout edits made in the editor's settings screens, then swaps the two elements in place; text typed on the page is not re-rendered, so the caret stays. It returns `501` when the theme defines no `site` renderer. The mobile menu's script is not re-attached after a swap, so reload to test it.

`POST /images` returns `path` relative to the project root, using forward slashes, for example `src/assets/uploads/hero-a1b2c3d4.png`. Store that string on an image field (`src` plus `alt`, and optionally `fit`: `cover` | `contain` | `auto`, and `position`: a CSS keyword pair such as `top left`. Both are omitted at their defaults, cover and center. `auto` makes the frame take the image's own aspect ratio): hero `image`, logo-strip `logos`, feature `items[].image`, text-and-image `image`, testimonial `items[].image`, and `site.logo`. The starter resolves any `src` that starts with `src/assets/`. During `astro dev`, a file the eager glob has not picked up yet is served from `GET /__bearminion/assets?src=src/assets/...`; when the file is gone, that route answers `404` with an SVG that says Missing image and names the file, so the page shows the gap instead of a broken-image icon. Every save checks that each `src/assets/...` path in the page and the site exists and fails validation (`400`, one issue per path, such as `sections.0.props.image.src`) when one does not. A production build still fails on a missing file.

`DELETE` and rename both refuse slug `index` with `409`, and no other page can be renamed to `index`, so the home page stays the same document at `/`. To change what the home page shows, edit its sections. When the site sets `pages.rename: false` or `pages.delete: false`, rename, delete, and a `/save` that changes a slug are refused with `409` `{ error: 'operation_locked', message }` and nothing is written. `GET /schema` reports the rules as `pageRules: { rename, delete }`. Rename writes the new file, then removes the old one. `PUT` keeps the existing filename and returns `400` if the body slug does not match the URL.

With a store that talks to a remote service (`githubStore`), a failure there answers `{ error, message }` with the store's code: `branch_protected`, `branch_moved` and `branch_exhausted` (`409`), `github_rate_limited` (`429`), `github_auth`, `github_forbidden`, `github_not_found`, `github_unreachable` (`502`).

`/pages` is the `pages` type plus the home and 404 pages, as it always was. An entry of a declared type lives in `content/<id>/<slug>.json`, a listing page in `content/<id>/_listing.json`, and a declared single in `content/singles/<id>.json`. `type` in `/save` and `/preview` is the id of the entry's type and defaults to `pages`. In `/save`, a single needs only `type` and `document`, a listing page `type`, `listing: true` and `document`, and a taxonomy's archive template `archive: '<taxonomy id>'` and `document`; `from` is for entries. An entry's save may carry `newTerms: [{ taxonomy, slug, title }]`: terms of flat taxonomies its type binds, written with it when the document names them (a term that exists by then is left as it is; a hierarchical taxonomy refuses them). A `PUT` to a term that changes its `parent` answers `409` `term_in_use` with `operation: 'move'` while it, or a term below it, is used. A new entry gets a first value in each required field that has no default (today for a date, the first choice of an enum), so `{ slug, title }` is enough to create one. A page cannot take a slug that is the address of a type, a listing or a single, and an entry cannot be called `page` when its listing's page numbers live at `/<type>/page/2`: both answer `409` `reserved_slug`.

Other status codes: `404` missing document, `409` duplicate slug or a protected `index` page, `413` body too large, `415` unsupported image, `422` a file already on disk does not match the schema.

From your site with `npm run dev` (Astro's default port is 4321):

```bash
curl -s http://127.0.0.1:4321/__bearminion/api/schema
curl -s http://127.0.0.1:4321/__bearminion/api/site

curl -s -X PUT http://127.0.0.1:4321/__bearminion/api/site \
  -H 'content-type: application/json' \
  --data-binary @content/site.json

curl -s http://127.0.0.1:4321/__bearminion/api/pages
curl -s http://127.0.0.1:4321/__bearminion/api/pages/index

# Save a page and the site together, as the editor does.
curl -s -X POST http://127.0.0.1:4321/__bearminion/api/save \
  -H 'content-type: application/json' \
  -d "{\"page\":{\"from\":\"index\",\"document\":$(cat content/pages/index.json)},\"site\":$(cat content/site.json)}"

curl -s -X POST http://127.0.0.1:4321/__bearminion/api/pages \
  -H 'content-type: application/json' \
  -d '{"slug":"notes","title":"Notes","template":"hero"}'

curl -s -X PUT http://127.0.0.1:4321/__bearminion/api/pages/notes \
  -H 'content-type: application/json' \
  --data-binary @content/pages/notes.json

curl -s -X POST http://127.0.0.1:4321/__bearminion/api/pages/notes/rename \
  -H 'content-type: application/json' \
  -d '{"slug":"field-notes"}'

curl -s -X DELETE http://127.0.0.1:4321/__bearminion/api/pages/field-notes

curl -s -F file=@src/assets/logo.png http://127.0.0.1:4321/__bearminion/api/images
curl -s http://127.0.0.1:4321/__bearminion/api/images
```

`curl` does not send `Origin`. The dev server still checks that the TCP connection is local, so these commands work on the machine running `astro dev` and fail from another host.
