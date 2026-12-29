# bearminion

## 1.32.2

### Patch Changes

- d2c19d8: A new site needs Node.js 22.23.4 or newer, and `npm create bearminion` checks that before it creates anything.
  
  Astro raised its own minimum to 22.23.4 in 7.5, and a new site starts on that Astro. Our docs still said 22.12, so on an older Node.js the site was created and installed, and then `npm run build` stopped with "not supported by Astro".
  
  - **`npm create bearminion` stops first** on an older Node.js, names your version and the one you need, and leaves no folder behind. Before Node.js 20.12 it used to end in a `SyntaxError`.
  - **The docs and `engines` of `create-bearminion` say 22.23.4.** Every newer major works too.
  
  No file of an existing site changes. The `bearminion` package still accepts Node.js 22.12, so a site that stays on Astro 7.3 keeps working on it. Updating Astro to 7.5 is what brings the new minimum.

## 1.32.1

### Patch Changes

- 2b693be: Newer dependencies: the editor uses Preact 11.3, and a new site starts from Astro 7.5, Tailwind CSS 4.3 and sharp 0.35.6. An existing site needs no change.
- 08f6b2b: History undoes what a commit did, part by part, and in pull request mode the editor shows what you saved.
  
  No file of your site changes with this release: install it, and that is all. The one thing to look at is an open `bearminion/edits` pull request, see below.
  
  **Undo changes…** replaces Restore in History. Restore put files back as they were *at* a commit, while the screen showed what the commit changed, so it could do nothing, bring back the wrong side, or drop later edits without a word.
  
  - **Choose what to undo:** every change of the commit with a checkbox, and what the file says now and after the undo. The rest of the file stays as it is, later edits included. The undo is one new commit, which can be undone too.
  - **Nothing newer is lost by accident.** A value edited again since, and an undo that deletes a page, are never ticked for you.
  - **Pages come back.** A deleted page returns to its address with the images it needs, and the redirect written with the delete goes. A page that moved goes back as one page, with what was written to it since.
  - **The checks of a save run first:** the schema, missing images, terms in use, addresses that are taken, page locks. When one fails, nothing is written.
  - In History, long texts show the part that differs, a deleted page has no empty row, and a merge commit of a local project shows what it changed.
  
  **Pull request mode** (`store: { mode: 'pr' }`)
  
  - **A save goes to the pull request of its page**, as the docs said. It went to a shared one, `bearminion/edits`, which the editor does not read: after a reload the page showed its old content, and the next save wrote that over the first one.
  - **The page is drawn from its pull request too**, and the header and footer from the one of the site settings. They came from the main branch.
  - **A page that exists only in a pull request can be opened at its address and saved.** It was answered with "not found".
  - The first save of a page no longer fails now and then with "GitHub could not find …": GitHub needs a moment to know a new branch.
  - A page and the site settings saved together are two pull requests. A page that changes its address gets one under the new address, with everything that was pending at the old one.
  - **If you have an open `bearminion/edits` pull request, merge or close it before you go on editing:** the editor does not show what is in it.
  
  For stores of your own: the versions port has an optional `undo()`. Without it there is no Undo button. `POST /versions/:sha/restore` still answers and will be removed in a later minor.

## 1.32.0

### Minor Changes

- 5233989: Update every starter file with two commands, start new entries from a template, and manage images from one place: their alt text, where they are used, and replacing them everywhere.
  
  **Updating your site:** after installing the package, run `npx bearminion status` and the commands it prints. From this release that includes `npx bearminion add site-files`, so no file has to be copied by hand any more, `EntryHeader.astro` and `Footer.astro` of 1.31 included.
  
  **Updates**
  
  - **`npx bearminion status` compares the starter's files that belong to no section too:** layouts, header and footer, page routes, `src/lib`, `global.css` and the theme's texts.
  - **`npx bearminion add site-files` brings them up to the release.** Files you never changed are replaced, and new files they need are added. A file you changed is never replaced unless you pass `--overwrite`. When you and the release both changed one, the command stops before it writes anything: `--diff` shows how it differs, and `--skip-changed` updates the others. Your content model, types, taxonomies, translations and uploads are never touched, and a starter file you deleted stays deleted.
  - **Site status in the editor lists them**, with the command to copy.
  
  **Content types**
  
  - **`template` on `multi()`**: the sections a new entry starts with, such as `template: ['text', 'cta']`, each with its own defaults. A name the site does not define stops it from loading and says which. Without `template` nothing changes, and Duplicate still copies the original.
  - **`npx bearminion add blog`** writes one: a new post starts with a Text, not with a Hero that repeated the title as a second main heading. An existing blog keeps its file; add the line to `src/lib/types/blog.ts` if you want it.
  
  **Media**
  
  - **One image, large:** click it in Media for the whole picture, its dimensions, size and path, and every place that uses it, with the alt text it has there.
  - **An alt text in the library**, one per language. Picking the image fills it in, and you can change it there. One tick also writes it where the image is used without one. It is stored in `content/media.json`; your pages keep their own copy.
  - **A picked image no longer gets the alt text "Image".** Without one in the library the field stays empty and asks for it. The field now says "required" only where the page cannot be saved without an alt text, which is the Gallery, and "recommended" elsewhere. Changing an image no longer leaves the old one's library text behind.
  - **Replace everywhere:** pick another image, and every page, entry, listing, archive, term and site setting that shows the old one shows the new one, in every language. The library's alt text for the old one goes with it. It is one commit online, or one pull request. The old file stays until you delete it.
  - **A list view** with sizes and dates, beside the grid. The choice is kept in your browser.
  - **A large library loads in parts.** The list has pages of ten, and the grid and the image picker have Load more, with the number left. The picker used to load every file in the library at once.
  - **Select several images and delete them at once.** The ones in use stay, and are named.
  - An image that only your unsaved edits use is no longer offered for deletion.
  - Escape in a delete dialog closes the dialog, not the whole screen behind it.
  
  **Fixes**
  
  - Duplicating, publishing or deleting in a list while the open page had unsaved edits made the browser ask "Reload site?" on `astro dev`. Nothing asks now, and the edits stay. When a file changes outside the editor, the editor asks in its own dialog, with Save, Cancel and Discard.
  - The "Add section" picker always opens whole. From the inspector it was cut off behind it, and low on the screen at the bottom.
  - In the SEO and cookie banner dialogs, text typed the moment they opened could land in the first field instead of the one you clicked.

## 1.31.0

### Minor Changes

- 0d14457: Edit a blog post's title and excerpt on the page, delete the page you are on, and fixes from a review of the whole package.
  
  **Two starter files changed:** `src/components/organisms/EntryHeader.astro` (title and excerpt typed on the page) and `src/components/organisms/Footer.astro` (the badge in every layout). They belong to no section, so `npx bearminion status` does not list them: a site made before takes them from the starter, or from `node_modules/bearminion/registry/default/files/src/components/organisms/`. Everything else works after updating the package.
  
  **Your work in the editor**
  
  - **An entry's title and excerpt are typed on the page**, like a section's text, and a click on its date opens the date in the sidebar. A change made in the sidebar or by undo shows in the header at once; an empty excerpt is hidden until it has text. (Starter `EntryHeader.astro`.)
  - **Editing a section of a blog post no longer drops its header** and its links to the previous and next posts from the page until the next reload.
  - **Duplicating, publishing or deleting from a list no longer reloads the page** a second later, which dropped unsaved edits, or asks about them after every action.
  - **Media asks before it deletes an image.**
  - **The page that is open can be deleted** from its list. Its unsaved edits go with it, and the editor opens the type's list page, or the home page.
  - **Each color override on Design shows its contrast** when it is below 4.5:1, on the row of that color, with the lowest ratio and the pairs it fails. The Light/Dark and tone tabs that hold such a pair carry a dot, and a line of the summary opens its tab.
  - **The footer badge shows in every footer layout.** Only Columns drew it, while the Footer tab offered it for all three. (Starter `Footer.astro`.) Emptying the badge, the footer text or the legal line in the sidebar removes it from the page at once, not after a reload.
  - **Duplicating, deleting or publishing an entry from a list no longer throws away unsaved edits** to the page that is open. Only the lists are read again.
  - **A click on a link in a rich text opens that link.** A link written in inline code or in `***bold italic***` before it was counted too, so the editor opened and changed the wrong one.
  - **A page that cannot be loaded says so, and why.** Every failure read as "this address is not a content document".
  
  **Content**
  
  - **A category cannot get the slug `page`** through a change of slug either. It was accepted, and then none of the taxonomy's terms loaded.
  - **Translating a single that was never saved** is refused while it lacks the fields its type requires. The copy stopped the next build.
  - **An image or video still in use is not deleted:** a taxonomy's archive page, a term, and the pages and site settings of other languages are checked too. Before, the delete went through and the image was missing there.
  - **An image is not deleted while a content file cannot be read**, as it may be used there. `DELETE /images/:filename` answers `409` `usage_unknown` and names the files.
  - An image or video that is there but cannot be deleted, a locked file say, is no longer reported as not found.
  
  **Forms and the hosted editor**
  
  - **A post from a page without JavaScript can no longer be sent on to another site.** An address on your own host starting with `//` became the address of another one in the redirect.
  - **Sign out from the editor:** your GitHub login sits above Collapse in the navigation, and a click on it opens **Sign out**. It asks first when there are unsaved changes. Signing out revokes your GitHub token, so a copied cookie stops working on GitHub too, and never fails on GitHub's answer. It then opens a "Signed out" page: you are still signed in on github.com, so on a shared computer use its **Sign out of GitHub too**, or the next person can sign in to the editor as you. **Sign in again** shows GitHub's account picker.
  - **A failed sign-in says why:** GitHub refused the app, the code expired, or GitHub could not be reached. GitHub's error code goes to the server log, never the secret.
  
  **Development**
  
  - An image that cannot be read no longer stops `astro dev`.
  - `npx bearminion add locale` stops on a `content/site.json` it cannot read, where it took the site for English.
  - A damaged `bearminion.lock.json`, or one a newer release wrote, is refused with the reason, and Site status shows it. It called every section up to date.
  - `/rename` and `/save` refuse a new slug with the same answers.
  - Types: `CreateEntryRequest` and `CreatePageRequest` are one type now and include `status` and `fields`. `ContentReadError` has `missing`.

## 1.30.1

### Patch Changes

- a40c538: Redirects: an address that stops a deploy no longer gets into the list, or no longer stops it.
  
  - **On Vercel, run `npx bearminion add redirects` once more and commit `vercel.ts`.** A redirect to a valid address with `:` or `(` in it, such as `https://en.wikipedia.org/wiki/Help:Contents`, was read by Vercel as a pattern and refused, and the whole deploy with it. The command replaces the file 1.30.0 wrote, unless you have edited it, and the Redirects screen says so until it is done. New sites start with the new file.
  - **To** refuses control characters, which a paste can bring along unseen. A space, a quote or an address that starts with neither `/` nor `http(s)://` was refused already; now the dialog says so at once, without asking the server, and marks the field. The address to send visitors to when a page is deleted works the same.
  - **To** on your own site is kept in the letters its slugs use: `/pocałunek-łez` is saved as `/pocalunek-lez`, also when pasted with its codes (`%C5%82`). Links to other sites and names of files stay as typed.
- 7bc35c1: The npm descriptions and READMEs say what the editor is: visual editing for Astro, on the page itself.

## 1.30.0

### Minor Changes

- c496919: Editor: a calmer top bar and navigation.
  
  - **Save and its state are one button**, full height in the corner of the window: "Saved" while there is nothing to write, then Save, with the number of unsaved changes beside it, which opens the list of them.
  - **Undo history sits between Undo and Redo** as your place in it (`3/4`). It lists this tab's steps, as before; the commits stay under History in the navigation, so the History button is gone from the top bar.
  - **The top bar shows the page's title only.** The content type, the address and, on the other screens, "Back to …" and "Settings / …" repeated what the navigation, the inspector and the heading already say. To go back to the page, pick it under Pages or press Esc.
  - Title, undo and redo stay in the bar while Navigation, Footer, Site and Design are open beside the page. On screens that cover the page, Preview is gone and Save appears only while something is unsaved. SEO keeps both.
  - The navigation marks its current item across its full width, its icons stay in place when it collapses, and in a short window it scrolls under a thin bar that covers no icons.
  - **The language being edited** comes first in the top bar, beside the navigation, on every screen of a site with more than one.
  - **Preview** has a slimmer bar, with the desktop, tablet and mobile switch, and starts at the width you were on.
  - **New** is all the button says on every list, and the Redirects screen keeps its note about hosts in a tooltip.
- 499f0ff: The hosted editor is much faster, and shows what it is waiting for.
  
  - **Far fewer calls to GitHub.** A request looks the branch up once and reads everything from that commit, and files that did not change since an earlier request come from the server's memory. On a small site, saving one redirect went from 62 calls in a row to 10. `githubStore({ perRequest: true })` does the same for a store you make per request yourself.
  - **A save online no longer waits 2.5 seconds** for a reload signal only the dev server sends.
  - **Opening the editor's address starts on the page**, not on the screen that was open last in that tab. A reload still comes back to where you were.
  - **Tablet and Mobile** stay covered by a loading note until the draft is in the frame, instead of showing the page twice. Switching between the two no longer loads the page again, and an unchanged draft is not drawn again. An edited listing or archive keeps its list of entries there.
  - **Lists, History and the settings screens show grey placeholders while they load**, where a click did nothing visible before. New on Redirects works at once.
  - **Saving and deleting a redirect, creating a page and deleting entries** show a spinner in the button; a redirect that takes longer says that it is being written to the repository.
  - **The editor is there when the page appears.** Its script was downloaded again on every page and the page showed without it for a second. The browser now keeps it until the editor is updated, and draws the page with the editor in place (Firefox versions without render-blocking scripts may still show the page a moment earlier).
  - **The 404 page can be edited online**, and an address that leads nowhere keeps the editor: it was left out of every page answered with 404.
- 5c601f2: Redirects: send visitors of an old address to a page that exists. They are kept in `content/redirects.json`, a site without that file builds exactly as before, and no file of your site has to change.
  
  - **Settings → Redirects:** a list of old addresses and where each goes, a page on the site or a whole link, searched, sorted and paged like the content lists. A row is added and changed in a dialog, where the new address is picked from the published pages or typed and the type is permanent (301, 308) or temporary (302, 307; a new one starts as 307), and carries the dates it was added and last changed. A row whose old address is a published page, or whose new one is no published page, is refused with the reason; chains are shortened and loops refused.
  - **Deleting a published page or entry** can redirect its old address in the same dialog. The delete and the redirect are one write, so one commit, or one pull request with `mode: 'pr'`.
  - **Changing the slug** of a published page or entry redirects the old address to the new one, unless you turn that off under the slug.
  - **Real redirects from the host:** a build on Netlify or Cloudflare writes the list into `_redirects`, beside the rules you have there. On Vercel a `vercel.ts` hands it over: new sites start with one, and `npx bearminion add redirects` adds it to a site made before. Other hosts get a page at each old address that sends the visitor on, and `siteRedirects(model, content)` from `bearminion` gives the checked list for a server of your own, with an nginx example in the docs. The `redirects` option of `bearminion()` names the host when the site is built elsewhere.
  - **The build** leaves out a row that stopped working, with a warning. `astro dev` follows the list as it is, without a restart. `loadContent()` returns the stored rows as `redirects`.
  - **API:** `GET`, `POST`, `PUT` and `DELETE /redirects`, `?redirect=` on the delete of a page or entry, and `redirect: true` with a rename (`/save` and `/rename`).

## 1.29.0

### Minor Changes

- af972fb: Every address a site draws now has the same form as its canonical URL and `sitemap.xml`, and the site chooses that form with `build.format` in `astro.config.ts`: `'directory'` (Astro's default) gives `/about/`, `'file'` gives `/about`. `trailingSlash: 'always'` or `'never'` also sets it. Until now the paths routes hand to a theme had no slash while the canonical URL and the sitemap of a default site had one, so hosts answered list, page-number, previous/next, term and language-switcher links with a redirect, and `hreflang` and the sitemap's alternates named addresses that redirect.
  
  - **In the package, fixed by upgrading:** `route.entries`, `route.pagination`, `route.ancestors`, `entryContext()`, `routeAlternates()`, `hreflangLinks()`, and the hosted editor's `getRoute()`, `getEntryContext()` and `getAlternates()` follow the site's form. `route.path` is unchanged: it stays without a slash, the key a route is looked up by.
  - **New:** `publicPath(href)` from `bearminion` gives an address on the site in its form (`/about` and `/about/` alike) and leaves links elsewhere, anchors and files alone; `renderRichText()` takes `href` to draw its links through it. The content keeps what was typed.
  - **In the starter:** `astro.config.ts` names `build.format`, and links typed in the editor (navigation, footer, buttons, links in text, the cookie banner's policy link), the canonical URL, `seo.canonical` and the breadcrumbs are drawn in the site's form. With `build.format: 'file'` the canonical URL is `/about`, no longer `/about.html`. A site made before takes these files from the starter: `src/layouts/Base.astro`, `src/components/seo/Seo.astro`, `src/lib/link-attrs.ts`, `src/components/atoms/Button.astro`, `src/components/atoms/Typography.astro`, `src/components/sections/cta/Cta.astro`, `src/components/organisms/ConsentBanner.astro`, `src/components/organisms/NavBranch.astro` and `src/pages/[...slug].astro`. Without them the package part still applies.
  - **Header fix:** with the `bar` and `centered` variants the line under the header runs the full width of the page, not only under the 80rem content column. A site made before takes `src/components/organisms/Header.astro` from the starter.
  - **Term translations (a gap in 1.28):** a term now has the Translations card pages have, on its own screen and on its archive page's Page tab: the term in each other language, add a translation (a copy at the top level of that language's terms), link one that exists, or unlink. It replaces the bare translation key field. The language picker on an archive page goes to the archive of the term's translation. `/translations` takes `taxonomy` and `slug` in place of `type` for a term.
  - **A term's own screen, or its archive:** a term with an archive page is edited on it: Edit and its title in the list open the archive, with the taxonomy current in the navigation, and its Page tab holds the term (title, slug, description, parent, SEO), the archive template's shared sections and, under them, the term's translations; Save writes the term and the template together. A new term, and a term of a taxonomy without archives, opens as a full screen like the site settings, in place of a modal. The term's SEO card opens the same dialog pages use, with every setting (SEO title, description, canonical, OG image, noindex, nofollow, JSON-LD), and its preview shows what the archive is built with (the shared Archive SEO, then the term's words and SEO), from the same function the build uses. What every archive shares is set in Settings → SEO, under **Archive SEO**: the social image, indexing and JSON-LD, written at once. A change marks the top bar Unsaved and the editor's Save (⌘S) writes the term, as on a page; leaving with changes, through the navigation or a link too, asks first. An empty SEO description now falls back to the term's description on its archive pages, as an empty SEO title already fell back to its title. The terms list says whether the taxonomy has archive pages, and where it has, each term's SEO (Custom or Auto, and noindex) and a View link to its archive; on a site in more than one language, which languages each term is translated into. Terms can be ticked and deleted together, as entries can; the bar on a content list also has Publish and Unpublish for the selected entries (the open one is changed on its Page tab, the home and 404 pages, singles and listing pages are always published), and two quick ticks now both count; the confirmation names the ones that stay (used by entries, or a parent whose terms under it stay), and a parent is deleted after its children. `GET /taxonomies/<id>/terms` gives each term's `translations` there (its translation's title per other language, or null).
  - **Fixes in the editor:** the URL column of a content list, its View link and the search-result preview of the SEO card show addresses in the site's form (`/blog/first-post/`); the schema tells the editor the form (`slashPolicy`). `publicPath()` leaves the not-found page (`/404`) without a slash, as Astro writes it as `404.html`, so its canonical URL in the starter is `/404`. Badges in lists (a page's home, system, single and editing, a translation's Draft, the new term columns) were drawn with the term picker's chip style since 1.28, lopsided and in the wrong font; the picker's chips have a class of their own now. A delete confirmation on a content list left an empty white box under the table; it is gone. The Page tab's Show in search engines switch is gone: it set the same `seo.noindex` as noindex in Edit SEO, which is now the one place for it. The Add image box in a dialog (a page's Edit SEO, the term's) kept the dialog's button style, so it lost its dashed border and padding; it now looks as it does in the sidebar. A term's slug field and list column are named Slug, as on pages, not Key. In the Translations card (pages and terms), **Unlink** sits at the end of each linked translation's row and unlinks that translation, in place of one button that unlinked the open document; `POST /translations/unlink` takes the `locale` of the document to unlink. A document left holding a translation key no other document holds is offered by Link existing… again (it used to be left out for good).
  - **Site status:** More to add has a Taxonomy box after Content type (`add taxonomy`, for the site's first type with a listing, with the taxonomies the site has), and every box links to the docs page that sets it up. Not installed is always shown, saying so when every section is installed. The hosted editor lists the release's sections it does not have too, read from the package when the editor is built.
  - **Archive nofollow:** Archive SEO's nofollow now reaches the archives (it was saved but not drawn).
  - **Translations in content lists:** on a site in more than one language, the pages list and each type's entries list say which languages every document is translated into, as the terms list does. `GET /pages` and `GET /types/<id>/entries` give each item's `translations`.
  - **Translated addresses:** a type takes `locales`, the paths, listing and archive segments it uses in another language: `locales: { de: { path: '/beitraege/{slug}', listing: { slug: 'beitraege' }, archives: { categories: 'kategorie' } } }`; a single takes `locales: { de: { path: '/mannschaft' } }`. Routes, the editor, `hreflang`, the language switcher and the sitemap follow them; files stay where they are. A code that is not one of the site's other languages is refused. `GET /types` gives each multi type's `locales`.
  - **Archive SEO patterns:** Archive SEO in Settings → SEO takes a title and description pattern (`{title} – articles`, with the term's `{title}` and `{description}`), which an archive uses while its term has no SEO title or description of its own. A template title without a placeholder, as saved before, is not used. `fillPattern()` is exported.

## 1.28.0

### Minor Changes

- bd8d00b: Taxonomies: categories and tags. Declare them with `defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() })` in the content model and bind them to content types with `multi({ taxonomies: { categories: { required: true }, tags: { multiple: true } } })`. Each term is its own file in `content/taxonomies/<id>/<slug>.json`, and an entry keeps the slugs of its terms in `terms`, so renaming a term never touches an entry. A site without taxonomies builds exactly as before. In the editor API (local and hosted), terms are listed with how many entries use each, created, edited, re-keyed and deleted; a term in use is never deleted or re-keyed, and an entry's terms are checked on save (`required` when it is published). In pull-request mode each term gets its own pull request. In the editor, a Taxonomies group in the navigation opens each taxonomy's terms (add, edit, delete, with how many entries use each), and an entry's Page tab gets a Terms group with a searchable picker per taxonomy its type uses (a new tag typed there is written with the entry, in the same commit or pull request; categories are added on their own screen). A binding with `archive: 'category'` gives each term with entries its own archive pages under the type's listing (`/blog/category/culture/theatre`: a term's address is its whole path, at most three levels, and a used term cannot move to another parent; paginated, a parent listing its children's entries too), indexed by default with `noindex` per binding, per term or in the taxonomy's archive template. Each taxonomy has one archive template, `content/taxonomies/<id>/_archive.json`, opened in the editor from any archive address: its sections are drawn under the list and its SEO is shared by every term's archive. In the editor and `astro dev` a term's archive shows before anything is filed under it; a build leaves it out. The term dialog edits a term's SEO and, on a multi-language site, its translation key. The starter draws them like listing pages; sites made before 1.28 need its updated `[...slug].astro`, `src/lib/content.ts` and `EntryList.astro` for archives only. `npx bearminion add taxonomy <id> [--hierarchical] [--to <type>] [--required] [--multiple] [--archive <segment>] [--noindex]` declares one and binds it (a second run only binds), `--files-only` brings a site's files up to date for archives, `add type --taxonomy <id>` binds existing taxonomies to a new type, and `status` lists the taxonomies. **Listing pages change too:** `_listing.json` takes an optional `description`, and the starter's `[...slug].astro` now draws a listing as title, description, list, page numbers and then its sections (sections used to come above the list and hide the title), so a listing with a hero section shows it under the list once that file is updated. **Entry pages:** the starter's entries (a blog post) get `EntryHeader.astro` (back link, date, title, excerpt, cover, and their terms linking to their archives) and `EntryNav.astro` (previous and next in the listing's order), and listings and archives the list and page numbers of bearminion.com; `entryContext()` and `StoreContent.getEntryContext()` give a theme the same data, and the route adds `BreadcrumbList` JSON-LD to entries and archives (`Base.astro` and `Seo.astro` take a `jsonLd` prop for it). **Pull-request mode:** the shared `bearminion/edits` pull request is titled after the entry its first save changed (`Edit blog: opening-night`, `Edit categories archive`, or `Edit content` for several) instead of `Edit edits`.

## 1.27.2

### Patch Changes

- 13b720b: The hosted editor now shows the site's own content types and locales. `createHostedEditor()` forwarded only some of the content model to the editor API and left out `types` and `locales`, so the hosted editor listed only the built-in types (home, not found, pages) and had a single language. It now passes the whole content model, so any option added to it later reaches the hosted editor too (#103).

## 1.27.1

### Patch Changes

- 2b2b546: Entries of a type with its own `draft` field (the starter's Blog) get the same Status control as pages, Published or Draft, instead of a Draft switch among the Fields. It still writes `fields.draft`, so files and builds read as before, and New entry offers "Start as a draft" for these types too.
- 2b2b546: A section whose `optional` lists only item keys (`optional: { items: { blocks: [...] } }`, no `props`) no longer breaks the editor: opening its Section tab threw and froze the inspector, and saving a page with it failed. `props` may now be left out and reads as none.

## 1.27.0

### Minor Changes

- c1b0da5: Locales: `npx bearminion add locale <code>` adds a language (and `--files-only` brings a site made before this release up to the files it needs). `defineLocales({ default, list })` in the content model declares the site's languages. The default keeps today's paths and addresses; other languages live in `content/<locale>/` and are published under `/<locale>/`, with `site.<locale>.json` overriding texts and links of `site.json`. Pages that translate each other share an optional `translation` key. The starter publishes every language with `<html lang>`, `hreflang` and sitemap alternates between linked pages, its own texts per language in `src/i18n/`, and a language switcher shown when `languageSwitcher` is on in `site.json`. In the editor, a language picker switches to the open page's translation (or that language's home page), and the Page tab's Translations card adds a translation as a draft, links an existing page or unlinks one; site settings in another language save only its texts and links. The hosted editor draws and edits every language, and in pull request mode each language's edits get their own branch (`bearminion/page/de/about`, `bearminion/site-de`). `bearminion status` lists the languages, and `add type` refuses an id that is one. The registry history now knows the earlier releases of the header, footer, mobile menu and base layout, so `add` updates them on sites that never changed them. A site without `locales` builds and edits exactly as before.

### Patch Changes

- 6ca78bb: `add locale` and `add type --files-only` also bring the starter files their new files import (the consent scripts, the Powered by link): created when missing, updated when untouched, a conflict when changed. A site whose other starter files were older than the group's stopped building after the command.
- 1a29036: History: a changed navigation or footer link reads "Header · link 5", not "Header · link 5 › link". Its text stays "link 5 › text".
- a4fb6d3: Locales: the language switcher is a menu after the header's buttons (the open language's code, each language by its own name in the list), so it fits any number of languages. The editor's tablet and phone frames, and the header after a settings change, draw it too: the theme preview's `site` renderer gets `alternates`.
- a2854f6: Lists: the search box sits in the row of the status tabs (All, Published, Draft, Unsaved), on the right, and focusing it draws one ring around the box instead of a second one around the text inside.
- 9aa6a40: The status pill in the page and entry lists is its normal size again. The Site status screen used the same class name for its page, and its padding blew the pill up.
- 9025c3e: `add locale` checks the code against Node's language data and names the language it adds (`Adding Deutsch (de, German)`). A code it does not know, such as a typo, stops it; `--force` takes it anyway. The docs list common codes and link the full registry.
- 61107e7: Media: drop images anywhere on the screen to upload them, with an outline while they are over it. The drop tile at the end of the grid is gone, and an empty library says how to add images.
- f469fd9: Site status: More to add lists Language, with the site's languages and the `add locale` command.

## 1.26.0

### Minor Changes

- 578cf62: Full-screen mobile menu: `defineSite({ header: { fullscreenMenu: true } })` adds a switch under Navigation → Header layout and allows `header.fullscreenMenu` in `site.json`. The starter offers it (off by default): the menu covers the screen, the header bar stays on top, the page stops scrolling, and Escape closes it. Existing sites copy `Header.astro`, `MobileMenu.astro` and the `site-definition.ts` line from the starter to get it.
- 7dd8745: History has two tabs: this tab's undo steps of each document, kept in sessionStorage until the tab closes, and the repository's commits of the content and images, with a full History screen that compares a commit field by field and restores it as a new commit (local git and hosted GitHub). The save copies in `.editor/history/` and the `/history` API are gone.
- 4c496f9: Site status, under Developer in the editor's navigation: the installed bearminion and whether npm has a newer one, each installed section compared with the release, the sections that can be added, and the hosted editor, content types and forms, each with its command to copy.

### Patch Changes

- 578cf62: Starter: the mobile menu draws no lines between items, so a link with a dropdown no longer stacks borders, and links under a parent sit closer together. `MobileBranch.astro` is not a file `add` updates: in an existing site, remove `border-b border-[var(--line)]` from its outer `div` by hand.
  
  The floating header's menu panel opens 8px below the pill and as wide as it, instead of touching its border and sitting 20px narrower: the pill's `backdrop-filter` made it the panel's containing block. In an existing site, change `inset-x-5 top-full` to `inset-x-0 top-[calc(100%+0.5rem)]` in `MobileMenu.astro`.

## 1.25.0

### Minor Changes

- 11616e5: Section spacing: every section gets **Top spacing** and **Bottom spacing** in the editor's Layout group, set to None, Half or Full of the section's own padding. They are saved as `spaceTop` / `spaceBottom` (`none` or `half`); a section without them keeps its padding as before, so existing pages do not change. The control shows only on sites whose sections render it: run `npx bearminion add <section>` to update untouched section files, which brings the new `SectionShell` with them. A custom layout with its own padding adds `section-space` and the same values as `[--section-pt:…]` / `[--section-pb:…]`.

### Patch Changes

- 909d428: Accessibility fixes in two starter sections. Steps (`keys` layout) reads a shortcut such as `Ctrl+S` from its keycaps instead of an `aria-label` on a plain element, which screen readers may ignore. Code tabs' panels are plain elements with the tab panel role, since a figure with a caption cannot take that role. Update untouched files with `npx bearminion add steps` and `npx bearminion add code-tabs`.

## 1.24.0

### Minor Changes

- afb88e3: Starter: one cookie choice for a site and its subdomains, with nothing to set up. A visitor who answers the banner on `example.com` is not asked again on `docs.example.com`, and the reverse: the choice is also kept in a `bm-consent` cookie on the site's own domain (180 days, `SameSite=Lax`, `Secure` on https), which the browser finds the way Google's `cookie_domain: 'auto'` does. The shared cookie wins over the site's own `localStorage`, withdrawing on one site turns analytics off on the others, and a choice made before this release moves into the cookie with its date, so nobody is asked twice. Localhost and IP addresses keep their own choice. `BEARMINION_CONSENT_DOMAIN=off` at build time keeps the choice to each host (for a domain shared with someone else's sites), and a domain such as `shop.example.com` shares it only there; any other value fails the build. Say in the banner text that the choice covers all your sites (Site tab, Edit banner).
  
  Advanced Consent Mode, for counting visitors who reject or ignore the banner. `site.consent.mode` is `basic` (the default, as before) or `advanced`, set with the new Count visits without cookies switch under Site → Cookie banner. In advanced mode the template loads the head snippet at once, after the Consent Mode defaults, so Google tags send cookieless pings until the visitor accepts; the body snippet still waits. The default banner message then says visits are counted without cookies (`CONSENT_ADVANCED_BODY`, `consentDefaults(mode)`; `consentCopy()` takes `mode` into account). The defaults script now also grants a returning visitor straight away, before any tag runs. `CONSENT_MODES` and `ConsentMode` are exported.
  
  New in `src/lib/consent.ts`: `consentDomain()`, `consentAdvanced()` and `consentDefaultScript()` (`CONSENT_DEFAULT_SCRIPT` stays). New in `src/lib/consent-store.ts`: `readChoiceCookie`, `choiceCookie`, `sharesDomain` and `domainCandidates`. `ConsentBanner.astro` takes a `domain` prop, and `Base.astro` passes it and handles advanced mode.
  
  Existing sites: these files belong to no section, so `npx bearminion status` does not list them. Copy `src/lib/consent.ts`, `src/lib/consent-store.ts`, `src/lib/consent-client.ts` and `src/components/organisms/ConsentBanner.astro` from the starter, and take the consent lines of `src/layouts/Base.astro` (the defaults script, the head snippet and `<ConsentBanner>`). Without the Base.astro change the banner still shares the choice on the site's own domain, but advanced mode does nothing.

## 1.23.2

### Patch Changes

- f48aa8b: Starter: an image with no picture (empty or `placeholder`) no longer draws its striped wireframe on a built site. The wireframe still shows on the dev server, in the hosted editor and in the docs section previews; a public build leaves the slot out and the layout closes up (text-image and the testimonial carousel drop to one column, a testimonial falls back to its initial, gallery tiles with no picture are skipped). New helpers in `src/lib/editing.ts`: `hasImageSrc` and `showsImage`.
  
  Media: a YouTube or Vimeo video takes its own shape instead of the section's Shape setting, so it no longer shows bars above and below. Vimeo is asked for the size (oEmbed) at build time, or on the server for the editor; a video it will not describe keeps the Shape setting. Vimeo now draws any bars in black (`transparent=0`) rather than in the colour behind the frame.
  
  Docs: a new [Update your site](https://docs.bearminion.com/updating/) page, linked from Getting started.
  
  Existing sites: `npm install bearminion@latest`, then `npx bearminion status` and the `npx bearminion add …` command it prints (features, gallery, hero, logo-strip, media, steps, testimonials, text-image).

## 1.23.1

### Patch Changes

- 994bd35: Picking an image from the library for an empty image slot on the page now stores an `{ src, alt }` image, so the page saves instead of failing with "expected object, received string". Save failures, upload and delete errors, and the "Another tab saved this page" notice now show as toasts at the bottom right of every screen: they stack, stay until you dismiss them, and a failed save's toast goes away once a save succeeds.
  
  Navigation, Footer, Site and Design settings now open in the right-hand sidebar instead of covering the page, so the header, footer, colours and page they change stay in view while you edit. The sidebar has the inspector's resize edge and shares its width; Close or Escape goes back to the inspector. SEO, Media and the content listings stay full-screen.
  
  The Media screen shows placeholder cards while the image library loads, and each thumbnail shimmers until its file arrives, instead of starting as an empty screen.

## 1.23.0

### Minor Changes

- f979b61: Three new sections and four new layouts, from the bearminion.com redesign. A new site does not get the sections; `npx bearminion add <name>` adds one.
  
  - **Code tabs** (`add code-tabs`): code samples in tabs, each with a title, a line of explanation and a file name, and up to six numbered points under them. The code panel is dark in every tone and draws trailing `//` and `#` comments in green. Layouts `side` and `top`.
  - **Compare** (`add compare`): options side by side in a table, with your column highlighted and a note under it. A row with a value too many or too few for the columns is refused. Layouts `centered` and `left`.
  - **Changelog** (`add changelog`): the latest releases, each with a version, a title, what changed and a link to the notes; the first one is shown as the latest. Layouts `cards` and `timeline`.
  - **Steps** gets `keys`, with a keyboard shortcut or a typed word in front of each step and a video beside them (new optional `keys`, `video`, `poster`, `caption` and `duration`), and `panel`, the steps as numbered tiles on an accent panel.
  - **Features** gets `screens`: a 16:10 screenshot on top of every card.
  - The editor's sidebar edits a field named `code` in a multi-line box.
  
  Existing pages keep working as they are: every new field is optional. A site made earlier gets the new layouts with `npx bearminion add steps` or `add features`, which replaces the files you did not change; `npx bearminion status` lists them.

## 1.22.0

### Minor Changes

- 6656dcd: The editor is now a shell around the page: a navigation on the left (Pages, every content type, Media, Navigation, Footer, Site, Design, SEO) that collapses to an icon rail with Ctrl/Cmd+\, a top bar with the breadcrumb, undo and redo, version history, the unsaved changes, Preview and Save, and a resizable inspector on the right with the Page and Section tabs. The page itself is still where you edit.
  
  - Content listings: every page and every entry of a content type in a table with search, Published, Draft and Unsaved tabs, sorting, bulk delete, duplicate, view and ten rows a page. `GET /pages` and the entries of a type also return `draft`, `noindex` and `updatedAt`.
  - Media: the image library with where each image is used, upload and delete. `GET /images?usage=1` returns the uses.
  - Navigation, Footer, Site, Design and SEO are full screens with a card per group. Search defaults moved from Site to SEO.
  - SEO: the site's structured data is edited inline, one card per JSON-LD block, instead of in a dialog. New Indexing switches turn search engines (`site.seo.robots`) and `sitemap.xml` (`site.seo.sitemap`) off for the whole site. A site created earlier needs three small edits to its own `Seo.astro`, `robots.txt.ts` and `astro.config.ts` for them to take effect: see the editor docs.
  - Pages have a status: a draft (`"status": "draft"`) is left out of the build, the listings and the sitemap, and still shows in `astro dev`. Files without a status stay published, and no file of your site needs to change for this.
  - Tablet and mobile frames show the unsaved draft at 820px and 390px.
  - The dock and the Save menu are gone: undo, redo, history, discard and commit live in the top bar.

### Patch Changes

- 8fa088c: Shorter npm description for `bearminion`, and `create-bearminion` no longer carries the `withastro` keyword, so the Astro integrations library lists BearMinion once.

## 1.21.0

### Minor Changes

- 4cc33c5: Content types: declare a blog, a news list or a fixed page in the content model, and get entries with their own fields, a sort order, a paginated listing page and lists in the editor. Guide: [Content types](https://docs.bearminion.com/content-types/). A site that declares no types builds the same HTML as before with the files it has.
  
  - **The home page is a fixed page.** "Home page" is gone from the page form, and so are `POST /pages/:slug/set-home` and `previousHomeSlug` in `POST /save`. No page can be renamed to `index`. Nothing in your content changes: `content/pages/index.json` is still the home page. To change what visitors see first, edit the home page's sections. If you really want another page's content there, swap the two files in git and set each file's `slug`.
  - **Content types in the editor API.** `types: defineTypes({ blog: multi({ path: '/blog/{slug}', fields, sort, listing }), about: single({ path: '/about' }) })` in the content model declares the site's own types next to the built-in home page, 404 page and `pages`. New routes: `GET /types`, `/types/:id/entries` (list, create, read, save, rename, delete), `/types/:id/listing` and `/types/:id/document`. `/pages` works as before. Deleting an image or video now also checks entries, listing pages and singles, and a page cannot take a slug that is the address of a type.
  - **Migrations are told the type.** A `ContentMigration` receives the content type's id as a third argument. Existing migrations need no change.
  - **Routing for types.** `siteRoutes(model, content)` lists every address of the site with what it shows (pages, singles, entries, and each listing page with its entries and pagination), `findRoute` picks one, and the hosted editor's `content.getRoute(pathname)` answers the same for one address from the repository. `loadContent()` also returns `entries`, `listings` and `singles`, and `contentCollections()` returns the extra collections under `types`. A site without `types` gets what it got before: two collections, the same pages.
  - **The starter publishes declared types.** `src/pages/[...slug].astro` draws pages, entries, singles and listing pages from one route list, with two new components for a listing: `EntryList.astro` (a card per entry: title, and `date`, `excerpt` and `cover` when the type has fields by those names) and `Pagination.astro`. Listing page 2 and later is at `/blog/page/2`, has its own title and canonical address, and is in the sitemap. An entry whose `draft` field is on shows in `astro dev` and is left out of a build. A site without types builds the same HTML as before.
  - **A build says when the site's files are too old for its types.** A site that declares a type but still has the route file from before content types fails `astro build` with the list of addresses that were not written and the fix (`npx bearminion add type --files-only`); `astro dev` warns. A site that declares no types is never checked.
  - **`npx bearminion add type --files-only`** updates the files of a site made before 1.21 to the ones that publish content types: the page route, the collections, the content readers and the two listing components. Files you did not change are replaced, files you changed stop the command, and your `astro.config.ts` and content model are never edited. Only a site that declares a type needs it.
  - **Content types in the editor.** Each declared type has its own list under Pages, in its sort order, with a New entry form; a title is enough to create an entry, and a required date starts as today. An entry opens at its own address. Its fields (date, excerpt, cover, a switch, a choice, a list) are edited in a Fields group drawn from the type's schema, and the section picker offers only the sections the type allows. Listing pages and singles are listed and edited like pages, with a fixed address. Links to entries are offered in the link picker and checked like links to pages. Drafts, undo and saved versions are kept per document.
  - **`npx bearminion add type`** declares a content type. In a terminal it asks for the id, many entries or one page, the address, the fields (text, paragraph, date, number, switch, choice, image, list), a listing page and the order; scripts and assistants pass `--kind`, `--path`, `--label`, `--field name:kind`, `--sort` and `--listing` instead. Each type is its own file in `src/lib/types/`, gathered by `src/lib/types/index.ts` and passed to the content model as `types: siteTypes`, so a second and third type are a new file and one line each. It checks the type as `astro dev` would, and that no page or other type has its address, before writing anything, and it updates the site's own files first, like `--files-only`. **`npx bearminion add blog`** is `add type` with the blog answered: posts at `/blog/<slug>` with a date, an excerpt, a cover and a draft switch, newest first, listed at `/blog`. A new site starts with pages only.
  - **A new site starts lean.** It has nine sections: Hero, Steps, Gallery, Features, Text, Text + Image, Media, FAQ and Call to action. Logo strip, Stats, Testimonials and Pricing are one `npx bearminion add <name>` away. The Contact section is not in a new site, because its form needs a handler and host glue to send anything: **`npx bearminion add form`** now adds the section along with them when the site has none. The sample pages link to `mailto:hello@example.com` where they linked to the Contact section. Existing sites keep every section they have.

## 1.20.0

### Minor Changes

- c6dad44: The hosted editor has live preview, and its guide is a page of its own.
  
  - **Live preview online.** A section just added, a layout switched and header or footer changes are now redrawn at once in the hosted editor, as in `astro dev`. Before, the preview endpoints answered 501 there and such changes showed only after Save and a reload. `bearminionHostedEditor` wires the theme's `src/lib/render-preview.ts` by itself (new option `previewModule`, a path or `false`); outside Astro, pass it as `editor.handle(request, { preview })`. Sites already on the hosted editor get it by updating `bearminion` and redeploying the editor project.
  - **`signIn: 'optional'` no longer answers 500 to visitors.** The starter's `[...slug].astro` reads the build's content when a server build has no props. Existing sites: `npx bearminion@latest add hosted` updates the file.
  - **Docs.** New page [Edit online](https://docs.bearminion.com/hosted-editor/): what the hosted editor is, who may edit (whoever may push to the repository), the setup in five steps, pull request mode, and its limits.
  - **No longer experimental on Vercel.** The hosted editor and `githubStore` are tested end to end on real Vercel deployments with a real GitHub App. Cloudflare Workers has run only in the local Workers runtime and stays experimental.

## 1.19.0

### Minor Changes

- 3713ac3: The starter footer shows a "Powered by BearMinion" link to bearminion.com, and the Footer tab can switch it off.
  
  - New `poweredBy` option in `defineSite({ footer })` (default false). When a theme enables it, the Footer tab gets a **Powered by BearMinion** switch and `site.json` accepts `footer.poweredBy`. The link is shown unless the value is `false`.
  - The starter adds `atoms/PoweredBy.astro` and renders it in the bottom row of every footer variant. Existing sites are not changed: copy `Footer.astro` and `PoweredBy.astro` (`npx bearminion status` lists them as outdated) and add `poweredBy: true` to `site-definition.ts` to get it.

## 1.18.0

### Minor Changes

- aa89b17: `npx bearminion add hosted` sets a site up for the hosted editor.
  
  - Writes the starter files the editor depends on (`src/lib/editing.ts`, `image-url.ts`, `env.d.ts`, the image components, `Seo.astro`, the page routes, and the Media and Logo strip sections when the site has them), `src/editor.ts`, and `astro.editor.config.ts`, the build of the editor deployment. It adds a `build:editor` script to `package.json` without reformatting it, notes everything in `bearminion.lock.json`, and prints the GitHub App and Vercel checklist. `--dry-run`, `--yes`, `--overwrite`, `--install`, `--diff` and `--json` work as for sections.
  - Never edits `astro.config.ts`. The editor build merges the site's config with the adapter and `bearminionHostedEditor`, so the public build cannot load editor code. Vercel only for now.
  - `status` and `add` now recognise the files of every release back to 1.0, not only 1.9 and later. A site made before 1.9 and without a lock file used to see its untouched files reported as `differs`; they are now `outdated` and `add` replaces them. `Seo.astro`, `env.d.ts` and the page routes are tracked as well, so `add hosted` can tell an old copy from one you changed.
  - Sites that already run the hosted editor with an environment-variable gate in `astro.config.ts` keep working and are left as they are.

## 1.17.0

### Minor Changes

- 6ed3bc2: The hosted editor can now be limited to named people, and it warns when a site's own files are older than it needs.
  
  - `auth: { allowedLogins: ['ann', 'bob'] }` narrows sign-in to those GitHub logins, on top of push access. It is checked at sign-in and on every request, so a login removed from the list is signed out at its next request. An empty list is refused.
  - The editor build warns when a starter site has no `src/lib/editing.ts`, or when `src/pages/[...slug].astro` or `src/pages/404.astro` never reads `Astro.locals.bearminion`. A missing `editing.ts` makes a page answer 500 after an image is uploaded in the editor.
  - Sites created before 1.16 do not get 1.16's fixes to `MediaFrame`, `Image`, `Seo`, `LogoStrip`, `env.d.ts` and the page routes from `npm update`. See "Keeping the site's files current" in the integration guide for the steps, then `npx bearminion@latest status`.

## 1.16.2

### Patch Changes

- a851229: Hosted editor: a page that uses an image uploaded after the last build no longer answers 500. The template's `Seo` (share image) and `LogoStrip` components threw for a file the build does not hold; on the hosted editor they now draw it from the editor's image route or leave it out. A page that cannot be drawn shows the signed-in person the reason, with the editor script on it, instead of a blank 500.

## 1.16.1

### Patch Changes

- fd6947c: Hosted editor: images no longer wait for a build. `/__bearminion/assets` serves an image from the repository to signed-in people, so previews in the editor and pages that use a file uploaded after the last build draw it at once instead of showing alt text or failing. The default template's components show the editor's empty-slot hints on the hosted editor deployment too (`src/lib/editing.ts`). Requests that arrive together when the GitHub token is about to expire now share one renewal, and one that loses the race keeps the old token while it works, so a page load no longer signs the person out.

## 1.16.0

### Minor Changes

- 7b4b9df: Add Markdown collections to the editor API (experimental): `collections: { blog: collection({ schema, path: 'src/content/blog/{slug}.md' }) }` lets the editor API list, read, create, save, rename and delete the entries of an existing Astro content collection, validated with the site's own Zod schema. A save rewrites only the frontmatter keys and body blocks that changed, so an unchanged entry produces no diff. Rename and delete are off unless enabled. Store keys with a leading slash now address the project root (`/src/content/blog/en/post.md`), which the file store and `githubStore` both support.
- 3b789a4: Add `bearminionHostedEditor` to `bearminion/astro` (experimental): turns a second deployment of your site into the hosted editor. It switches to server output, signs people in, and draws each page from the repository's current content with the editor overlay on top, while the public site stays a static build with no editor code. The default template's pages read `Astro.locals.bearminion` when it is set. `bearminion/hosted` also gains `createStoreContent`, `createHostedMiddleware` and `HostedEditor.scope`.
- d555385: Add `createHostedEditor` to `bearminion/hosted` (experimental): GitHub App sign-in (OAuth with PKCE, encrypted session cookie) in front of the editor API. Each request runs on the signed-in person's own GitHub token, so commits are authored by them and the repository's branch rules apply; only people with push access to the repository may sign in. The editor overlay is also built as one browser script (`bearminion/hosted-overlay`), which `createHostedEditor` serves and injects into pages for signed-in people only.

## 1.15.0

### Minor Changes

- e8285c6: Add `bearminion/hosted` (experimental): the editor API without Node, for a Worker or a serverless function, with `createHostedContext`, `handleHostedRequest` and `githubStore`. The editor API itself no longer imports Node modules: undo history, Commit changes and the form-handler lookup are now optional capabilities of the editor context, which the local dev editor fills in as before.

## 1.14.0

### Minor Changes

- 5ae0f26: `githubStore` gets `mode: 'pr'`: each edited page gets a branch and a pull request of its own, later saves join it, and nothing is ever merged. Stores can now expose `scoped(scope)` for this, and the editor API uses it per page, site, upload and batch save.

## 1.13.0

### Minor Changes

- d6de040: Add an experimental `githubStore` (`bearminion/astro`): a content store that commits edits to a GitHub repository through the Git Data API. One save is one commit, and uploads are committed as binary files. Store failures now reach the editor as readable errors (`branch_protected`, `github_auth`, `github_rate_limited`, and others) instead of a generic 500.

## 1.12.0

### Minor Changes

- 1435da5: `bearminion({ pages: { rename: false, delete: false } })` locks page operations for sites whose addresses carry search ranking or are the target of redirects. Both default to `true`, so nothing changes unless you set them. A locked operation is refused by the API with `409` `operation_locked`, whoever asks: the rename route, the delete route, set-home, and a save that changes a slug (making another page the home page counts as a rename, because the old home page moves to a new address). The editor makes the slug read-only, disables the Home page switch and hides Delete. `GET /schema` reports the rules as `pageRules`.

### Patch Changes

- 1435da5: The New page form makes the slug from the title as you type it, until you edit the slug by hand, and numbers it when a page with that slug exists (`about-2`). Changing a title afterwards never changes the slug. A failed create now shows the server's reason in the form instead of doing nothing. `slugifyAnchor` writes accented letters as the plain letter (`ą` is `a`, `ł` is `l`, `ß` is `ss`) instead of turning them into hyphens, so `Łódź` is `lodz` and not `o-dz`; this also fixes section anchors suggested from non-ASCII headings.

## 1.11.0

### Minor Changes

- a5d09d9: Upload rules for images. `maxImageBytes` sets the largest image the editor accepts (default 5 MB, as before); the editor now checks it in the browser and names the file size and the limit before anything is uploaded. `imageConvert: { to: 'webp', maxWidth, quality }` makes the editor scale and re-encode images as WebP in the browser before they are uploaded, which keeps large phone photos out of the repository and drops their metadata. It is off by default, an image that would come out larger is kept as it is, and GIFs are never converted. `GET /images` also returns the rules as `limits`.

## 1.10.1

### Patch Changes

- 23f9084: New sites include an `AGENTS.md` (and a `CLAUDE.md` pointing to it) for AI assistants. It leads with the rules that keep secrets out of the chat and out of git, then walks through the Contact form: write the files with `add form`, run `check form`, and ask the person to confirm each step the assistant cannot see (the variables on the host, a verified domain, a redeploy, a real message).
- 88fae9e: `check form` now says when a `PUBLIC_` value such as the Turnstile site key sits under `vars` in the Wrangler config: that reaches the running Worker only, so the page has no widget; it has to be a Build variable. The Cloudflare guide adds the Turnstile secret to its settings and says a build variable needs a new build.
- 62e89bc: `npx bearminion add form <service>` now asks which host the site runs on, in a terminal, when nothing in the project names one (or two hosts do). It offers Vercel, Netlify and Cloudflare, and Enter writes the handler alone, as before. With `--host`, with `--json`, or without a terminal it does not ask.
- 88fae9e: The Cloudflare Wrangler config that `add form --host cloudflare` writes now uses `"run_worker_first": ["/api/*"]` instead of `true`, so page views are served from the built site without running the Worker, and only `/api/*` reaches the handler. A site that already has `true` keeps working. Tried on a real deploy: pages load, `/api/contact` answers, and a message arrives.

## 1.10.0

### Minor Changes

- a10e4a7: New command `npx bearminion check form`. It reads the site's files and environment and names what keeps the Contact form from working: a missing handler or glue file, an import without `.js`, a Netlify function in the wrong folder or without a path, a Wrangler config without `main`, with the placeholder name or without `CONTACT_FROM` and `CONTACT_TO` under `vars`. Each problem comes with its fix. It writes nothing and cannot see the host's own settings. `--host` and `--json` work as for `add form`.

## 1.9.3

### Patch Changes

- e94dcc1: Fix the release of `create-bearminion`, which was never published after 1.8.0: publishing both packages rebuilt them at the same time, and bearminion's build emptied the files create-bearminion's build was reading. The release now builds each package once, in order.

## 1.9.2

### Patch Changes

- 9c0466c: `npx bearminion add form resend --host netlify` and `--host cloudflare` write the Netlify Function (`netlify/functions/contact.mts`) and a Cloudflare Worker (`worker.ts`, plus a `wrangler.jsonc` when the site has no Wrangler config) next to the handler. A real message has gone through Resend on Vercel, Netlify and Cloudflare. A failed handler now logs its message as text, which Cloudflare's logs had dropped. `.env.example` no longer spells out Cloudflare's test keys, which made Netlify's secrets scan fail a build that used them, and the Forms guide says how to keep the public site key out of that scan.
- 6fb095f: The Contact form's Turnstile check turns on by itself when `TURNSTILE_SECRET_KEY` is in the environment, so the widget on the page can no longer sit in front of a server that checks nothing. `turnstile: true` still requires it and `turnstile: false` turns it off. A genuine token is also refused when Cloudflare says the widget was served on a host other than the one the function runs on; `turnstile: { hostnames }` lists others. The visitor address sent to Turnstile now comes from the host's own header, or the last `x-forwarded-for` entry, not the first, which the visitor can set. A site that had the secret key set and no option now checks tokens: if its page has no site key, the form refuses every message until the site key is set.

## 1.9.1

### Patch Changes

- dd5c397: The Vercel function that `npx bearminion add form resend --host vercel` writes now imports the handler as `../src/forms/contact.js`. Vercel runs the function as an ES module, which does not guess file extensions, so the extensionless import failed with `ERR_MODULE_NOT_FOUND`. A site that already has the old `api/contact.ts` needs the same one-word change, or `npx bearminion add form resend --host vercel --overwrite`.

## 1.9.0

### Minor Changes

- d1c211b: `npx bearminion add <section...>` copies a section into an existing site, with the atoms, molecules and helpers it imports, and lists it in the generated section files. It writes a file only when the site has none, or has an earlier release's copy that nobody changed; a file you changed stops it, and nothing is written unless you pass `--overwrite`. `--list`, `--dry-run`, `--yes`, `--diff`, `--install` and `--json` are there for people and for scripts. New sites start with a `bearminion.lock.json`, and `add` keeps it up to date. The files come from a registry that ships inside the package, so nothing is downloaded. See [The command line](https://github.com/fluffy-corgi-software/bearminion/blob/main/docs/cli.md).
- 7819b98: `npx bearminion add form resend --host vercel` writes the Contact form's handler to `src/forms/contact.ts` and the Vercel function that runs it. It is the first form recipe sent through a real service; Formspree, Web3Forms, Postmark, Slack and the Netlify, Cloudflare and Astro glue stay in the Forms guide as files to copy until each has been tried. The handler is written with example `FROM` and `TO` addresses and refuses to send until you change them. The command never replaces a handler you wrote unless you pass `--overwrite`, and it notes the files in `bearminion.lock.json`. `BEARMINION_FORMS=required` in the host's build environment makes `astro build` fail while a Contact form has no handler. See [The command line](https://github.com/fluffy-corgi-software/bearminion/blob/main/docs/cli.md#add-a-form-handler).
- 7819b98: A detail in the Contact section has a **Hide from crawlers** switch. Switched on, the built page carries the email address or phone number scrambled and a few lines of script show it when the page loads, so crawlers that only read the HTML find nothing to collect. It is off by default and changes nothing for existing sites. The editor can now show an optional on/off switch on a list item that does not have it yet. The form recipe for Resend reads the sender and receiver from `CONTACT_FROM` and `CONTACT_TO`, so no address is written into the repository.

### Patch Changes

- 75bf724: A text field you edit in the sidebar now shows on the page before you save. It used to update only when the same text was typed on the page itself, so a change to, say, a Contact detail or an eyebrow stayed invisible until you saved and reloaded.

## 1.8.0

### Minor Changes

- 305d094: A section type is now a directory, and nothing else has to be edited. `npx bearminion sync` (new command) writes `definitions.gen.ts` and `components.gen.ts` from the directories under `sections/`; the starter's hand-written `registry.ts` and the `case` per section in `SectionList.astro` are gone. The new `sectionsDir` option makes `astro build`, `astro check` and `astro sync` stop when the generated files are stale, and `astro dev` warn. `npx bearminion sync --check` is the same test for CI.
  
  Sites created before this release keep working as they are. To move one over, copy `definitions.ts`, `SectionList.astro` and `astro.config.ts` from a new site, delete `registry.ts`, run `npx bearminion sync`, and read [Add a section type](https://github.com/fluffy-corgi-software/bearminion/blob/main/templates/default/README.md#add-a-section-type).

## 1.7.0

### Minor Changes

- 2978aaf: Run your own code behind the Contact form, with its keys on the server and in the environment. The new `bearminion/forms` entry has `defineForm(handler, options)`: put it in `src/forms/contact.ts` and add a few lines of glue for Vercel, Netlify, Cloudflare or an Astro endpoint (all in the Forms guide). The form always posts to `/api/contact`; nothing about it is stored in the content files. The handler receives the message and your environment, and returns nothing, `{ ok: true, message }`, `{ ok: false, error, fieldErrors }`, or throws a `FormError`; any other error becomes a plain "could not be delivered" for the visitor and goes to your log. It answers `POST` only, reads JSON, multipart and urlencoded posts, refuses posts over 64 KB and posts from other sites (`origins` lists the exceptions), and drops a filled trap field on the server too. It uses only `Request` and `Response`, so one file runs on every host. `astro dev` serves each file in `src/forms` at `/api/<name>`: a dry run that prints the message by default, and your handler for real with `BEARMINION_FORMS_LIVE=on` in `.env.local` (turn the route off with the `forms: false` option). Cloudflare Turnstile: set the public site key as `PUBLIC_TURNSTILE_SITE_KEY` where the site is built, and `defineForm(handler, { turnstile: true })` checks the token with `TURNSTILE_SECRET_KEY`; `verifyTurnstile` is exported too. A failed send now shows its error in a message at the bottom of the screen that stays until the visitor closes it. A handler's `{ ok: true, message }` replaces the thank-you text. The starter gets a `.env.example` listing those variables. The Forms guide is rewritten so you can set all of it up yourself.
- 2978aaf: The Contact form no longer says "Message sent." for a message that went nowhere. It posts with `fetch` to `/api/contact` and shows the states: sending, sent, an error from the handler, field errors under their fields, and no connection. A trap field and a 1.5 second minimum time drop what a script sends. While `src/forms/contact.ts` does not exist, `astro dev` and `astro build` print a warning (never an error), the section's settings in the editor show the same warning, and a visitor who sends the form gets an error. `bearminion` exports the types `FormSubmission` and `FormResult` for handlers you write yourself. `defineSection` takes a `form` option: the handler a section posts to, which the editor's sidebar reports on, and a new editor route `GET /forms` says whether its file exists. **Breaking for sites that set an endpoint:** the Contact section no longer has an `action` prop. Content version 3 drops `action` (and `format` and `turnstile`) from every Contact section, and the file is rewritten the next time it is saved. Copy a form service's address into a handler first: the Forms guide has complete files for Formspree and Web3Forms. New guide: Forms.

### Patch Changes

- 2978aaf: Fixed an error in the browser console, "Cannot read properties of undefined (reading 'toLowerCase')", when the browser autofilled a form on a page with the editor. Autofill sends key events without a `key`, and the editor's keyboard shortcuts assumed one.
- 60cfb70: The Contact form works with JavaScript off. A browser that posts the form itself is no longer left on the raw JSON answer: `defineForm` redirects it back to the page, to a "Message sent." block or a "not sent" line (only when the `Referer` is on the same site; otherwise the JSON answer stays). Pages with section motion were also invisible without JavaScript, because sections start transparent and a script reveals them; they now show.
- 2978aaf: Fix: a video uploaded in the editor now plays in the dev site straight away. Vite learns which files `public/` holds from its file watcher, and the editor keeps the videos folder out of that watcher so uploads do not reload the page, so a new video answered 404 until `astro dev` was restarted. The editor now tells Vite about the one file that was added or removed. The template's `astro.config.ts` also reads `BEARMINION_VIDEOS_DIR` (used by the tests, like the content and uploads overrides).

## 1.6.0

### Minor Changes

- eec6f3d: New starter sections and editor features.
  
  - **Gallery** section: grid, masonry and featured layouts, a keyboard-friendly lightbox, an optional box around each picture, and required alt text.
  - **Text** section: long-form rich text for an About or policy page, with a narrow, readable column on by default. Rich-text fields can opt into **H2** and **H3** (`data-rich-headings`); `renderRichText`, `sanitizeRichHtml` and `stripPlainRich` take a `{ headings }` option.
  - **Media** now covers video: the separate Video section is gone, and Media gains `playback` (`controls` or `loop`). Content `schemaVersion` 2 migrates existing Video sections to Media automatically.
  - **Video uploads**: upload an mp4, webm, mov or ogv to `public/videos` from the editor (`videosDir`, `maxVideoBytes`, default 50 MB), pick an uploaded one, and see what a pasted link is or why it will not play. New API routes `GET`/`POST /videos` and `DELETE /videos/:filename`.
  - `parseMediaSource` and `VIDEO_FILE` are exported from `bearminion`.

### Patch Changes

- eec6f3d: Clearer package descriptions and READMEs: what BearMinion is, who it is for, and what `create-bearminion` refuses (a folder that is not new or empty).

## 1.5.0

### Minor Changes

- 8a428e7: Sitewide JSON-LD. `site.seo.jsonLd` is optional (up to 10 blocks, 50 KB, so no migration) and the default template emits its blocks on every page. A page's own `seo.jsonLd` still replaces only the generated `WebPage` block, and a block with the same `@id` is emitted once, the page's first. With the conventional ids `<url>/#organization` and `<url>/#website` in the site's blocks, the generated `WebPage` gets `isPartOf` and `publisher` as `@id` references. The Site tab has a Structured data group with an Edit JSON-LD dialog and a Generate button that fills an `Organization` and a `WebSite` from the site name, address and language, replacing blocks with the same `@id`. The logo is added only for a full https address. A warning shows while the site address is still `example.com`. `siteJsonLdIds`, `mergeJsonLd`, `hasJsonLdId`, `generateSiteJsonLd`, `upsertJsonLd` and `isPlaceholderSiteUrl` are exported; themes that emit JSON-LD should use `mergeJsonLd` (see the theme docs).

## 1.4.0

### Minor Changes

- 5d333af: Cookie banner for analytics. `site.consent` (`enabled`, `title`, `body`, `accept`, `reject`, `settings`, `policyLabel`, `policyHref`) is optional, and the banner is on by default: a site that has analytics snippets now asks visitors first, so one that did not want a banner needs `consent.enabled: false` (Site tab, Cookie banner switch). The template sets Google Consent Mode v2 to denied before any tag, keeps the snippets in `<template>` until the visitor accepts, then sends the update and runs them. A footer link, or a corner cookie icon (`reopen: "icon"`), reopens the banner, and withdrawing clears Google Analytics cookies and reloads. The Site tab has a Cookie banner group with the switch and an Edit banner dialog for the text and a privacy policy link. `siteConsentSchema`, `CONSENT_REOPEN`, `consentCopy`, `CONSENT_COPY`, `CONSENT_LIMITS`, `CONSENT_HREF` and `consentTextIssues` are exported. Themes that emit the snippets should hold them back the same way (see the theme docs).

## 1.3.0

### Minor Changes

- 4de8434: Custom JSON-LD and analytics snippets. A page's `seo.jsonLd` holds parsed JSON-LD blocks that replace the generated `WebPage` markup, and `site.analytics` (`head`, `bodyEnd`) holds raw snippets the template emits on the live site only: not in `astro dev`, and not in Vercel or Netlify preview deployments. Nothing needs configuring; `BEARMINION_ANALYTICS=on|off` overrides the choice for hosts that cannot be told apart. The Pages tab shows an SEO card (search result preview and badges) with an Edit SEO button that opens a dialog for every SEO field, including JSON-LD with validation and script-tag unwrapping. The Site tab has an Analytics & scripts group. `parseJsonLdInput`, `formatJsonLd`, `jsonLdWarnings`, `jsonLdSchema` and `siteAnalyticsSchema` are exported. Themes need to render the two new fields (see the theme docs).

### Patch Changes

- 826b0ac: `create-bearminion` speaks in the BearMinion voice: the prompts, progress lines, errors, next steps and `--help` text. The messages say the same things, with fewer words and a grumpier bear.
- 2032a4a: Template: footer columns stay left-aligned on small screens instead of piling up on the right. They stack in one column on phones, two columns on larger phones, three columns on tablets, and sit beside the brand block from wide layouts up.

## 1.2.1

### Patch Changes

- 0a2301e: The package pages link to the new website and documentation: the npm homepage is https://bearminion.com, and the READMEs (including the template's) point to https://docs.bearminion.com instead of Markdown files on GitHub.

## 1.2.0

### Minor Changes

- 4c3f823: Rich text has inline code: text between backticks is stored as `` `code` ``, rendered as `<code>`, and toggled with a new Code button in the on-page format bar. Nothing inside code is parsed as markdown. List items under `points` are edited as rich text in the sidebar.
- 19c1e5a: Section tab controls follow the section's schema instead of guessing from values:
  
  - Any string enum inside a section's props (such as a list item's `icon`) is a choice in the sidebar instead of a free text box. A new `icons` option on `defineSection` draws the choices of a field as an icon grid: `icons: { 'steps[].icon': { terminal: 'M4 5h16…', … } }`, SVG path data on a 24 × 24 grid, one per choice.
  - A new `showWhen` option on `defineSection` hides props the section's options make unused, such as `{ poster: { kind: 'video' } }`. A list matches any of its values, and `variant`, `tone` and `motion` count as options. Hidden props keep their value in the file.
  - Variant, tone and choice options with up to four choices are segmented controls instead of selects.
  - An image prop that is missing from the content now offers an image slot whatever it is called. It used to be a text box unless the prop was named `image` or `logo`, so a missing `poster` could not be set.
  
  `defineSection` checks `icons` and `showWhen` against the schema and options and throws on a mistake. `GET /schema` serves `fieldChoices`, `fieldIcons`, `fieldImages` and `showWhen`.

### Patch Changes

- 9261888: The live preview now runs the scripts of a section type that was not on the page before, so a section added from the picker works before you save (a copy button, a looping video). A sidebar value that has no text of its own on the page, such as a video link or a section option, now updates the preview as you change it instead of after a save.

## 1.1.0

### Minor Changes

- 8a97a6c: Released together with `create-bearminion`, which now shares this version number. No changes to the package.

## 1.0.1

### Patch Changes

- 0fb0cc9: Published through npm trusted publishing, with a provenance attestation that links the package to its source commit and build. No code changes.

## 1.0.0

First public release.

- Content model: pages and site settings as JSON in the repository, validated with Zod against the site's own `defineSection`, `defineSite` and `defineTheme` definitions, with content migrations (`schemaVersion`).
- Entry points: `bearminion` (runtime-neutral schemas and helpers), `bearminion/astro` (integration, file store, loaders), `bearminion/content`, `bearminion/rich-text` and `bearminion/marks`. `astro` 7 and `zod` 4 are peer dependencies.
- Dev-only inline editor: click-to-edit text, rich text (bold, italic, links, lists) on ProseMirror, section toolbar (move, add, duplicate, settings, delete), sidebar tabs for pages, section, navigation, footer, design and site settings, and a palette derived from three seed colors with WCAG contrast checks.
- Images: an upload library that includes the theme's own images, fit and position controls, and guards against deleting an image that saved content or the unsaved draft still uses.
- Saving: one transactional `POST /save` for the page and the site, with validation issues reported per file; undo and redo, version history in `.editor/history/`, drafts kept in `localStorage`, and optional local git commits (`bearminion({ git: true })`, never pushes).
- Security: the dev API answers only local, same-origin requests; uploads are checked by signature; pasted HTML is parsed and reduced to the supported subset.
- Production: `astro build` ships a static site with nothing from the editor in it.
