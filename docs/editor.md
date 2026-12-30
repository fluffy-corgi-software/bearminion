---
title: The editor
description: "Everything the BearMinion editor does: inline editing, sections, the shell around the page, content listings, media, settings, drafts, saving, history and git."
---

The editor is an overlay on your own site. You edit the page where it is, and a shell around it holds everything that is not on the page: a navigation on the left, a top bar, an inspector on the right, and full-screen views for your content, media and settings. Nothing reaches your files until you save.

This page describes the editor on your computer, in `astro dev`. The same editor can run at a web address where people sign in with GitHub: see [Edit online](hosted-editor.md), which also lists [what differs there](hosted-editor.md#what-differs-from-the-editor-on-your-computer).

![The editor open on the home page: the navigation on the left, the top bar, the page in the middle with a section toolbar, and the inspector on the right.](images/editor-overview.webp)

On this page:

- [Open the editor](#open-the-editor)
- [Edit text on the page](#edit-text-on-the-page)
- [Edit sections](#edit-sections)
- [The editor shell](#the-editor-shell): [the navigation](#the-navigation), [the top bar](#the-top-bar), [the inspector](#the-inspector), [content listings](#content-listings), [Media](#media) and the settings screens: [Navigation](#navigation), [Footer](#footer), [Design](#design), [Site](#site) and [SEO](#seo)
- [Images](#images)
- [Preview](#preview)
- [Save, drafts and history](#save-drafts-and-history)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Open the editor

Run `npm run dev` in your site (`pnpm dev` from the root of the BearMinion repository) and open it in the browser. The editor frames the page: it sits below the top bar, between the navigation and the inspector, and scrolls on its own. The site's sticky header sticks to the top of that frame, and its media queries still see the whole window, as before. Ctrl+E or Cmd+E opens and closes the inspector.

## Edit text on the page

Click any text marked `data-field` and type. Enter commits a single-line field. Pasting into a plain field pastes plain text.

### Headings and the site name

Select words in a heading or in the site name to open the format bar. It sets weight (400, 500, 600, 700) and font (sans, serif, mono) for the selection.

![The format bar over a selected word in a heading.](images/editor-format-bar.webp)

Replacing a heading keeps inline marks aligned with the new text. A mark is dropped when its word is gone.

### Formatted text

Fields whose path ends in `body`, `intro`, `sub`, `description`, `quote`, `note`, `thanks` or `a`, list items under `points`, and any field with `data-field-kind="rich"` are edited as formatted text.

![The text toolbar under a rich-text field: bold, italic, code, bulleted list, numbered list and a link field.](images/editor-rich-toolbar.webp)

| Control | Result |
| --- | --- |
| Bold, italic, code | `**bold**`, `*italic*`, `` `code` `` |
| Link | `[text](url)`. Add `{new}` or `{same}` so the new-window choice round-trips |
| Bulleted or numbered list | `- item`, `1. item` |
| Enter | In a list, starts the next item. On an empty item, leaves the list. Elsewhere, a line break |

The stored value is Markdown, with blank lines for paragraphs. Text in backticks is literal: nothing inside it is parsed.

Headings are fields, and images are [image slots](#images). Rich-text fields have no heading buttons, with one exception: a field the theme marks with `data-rich-headings="true"` (the starter's Text section) adds **H2** and **H3** buttons to the toolbar. They write `## heading` and `### heading` on their own line. Enter at the end of a heading starts a paragraph, and Shift+Enter does nothing in one. Pasted `h1` to `h6` become H2 or H3 there, and are dropped everywhere else.

#### What the starter renders

The starter renders that Markdown as `strong`, `em`, `code`, `a`, `br`, `p`, `ul` and `ol`, and escapes every other character.

- `javascript:`, `data:` and `vbscript:` URLs are dropped.
- `http` and `https` links get `target="_blank"` and `rel="noopener noreferrer"`, unless `{same}` is set.
- Pasted HTML is parsed with `DOMParser`, read back as that Markdown subset and rendered again. Images, attributes and event handlers from the clipboard are dropped, and so are headings in a field that has none.

### Links and buttons

Click a link or button on the page to open a popover for the label, the URL and “Open in new window”. Buttons and call-to-action links also take an optional HTML id. Optional buttons have a Remove action.

## Edit sections

Hover or select a section to outline it and show a toolbar on its top edge.

![A section toolbar: name, move up, move down, add, duplicate, settings, delete.](images/editor-section-toolbar.webp)

| Control | What it does |
| --- | --- |
| Name | The catalog label plus the anchor, such as `Pricing · #pricing`. Truncated, with the full text in a tooltip |
| Move up, move down | Disabled at the ends |
| Add | Opens “Add above” and “Add below”, then the section-type list |
| Duplicate | Asks for confirmation, then changes the draft |
| Settings | Opens the [Section tab](#section) of the inspector for this section |
| Delete | Danger style. Asks for confirmation, then changes the draft |

The toolbar stays visible while the section is in view. When the section top scrolls past, it pins under a sticky site header until the section ends. It does not cover the next section's toolbar. Escape cancels a confirmation and Enter confirms it.

## The editor shell

![The shell: the navigation on the left, the top bar, the page and the inspector.](images/editor-overview.webp)

### The navigation

The left column has four groups, and a fifth, **Taxonomies**, on a site that declares any:

| Group | Items |
| --- | --- |
| Content | **Pages**, then one item for every multi content type the site declares (see [Content types](content-types.md)), then **Media** and **[History](#history)**. Each content item shows how many documents it has |
| Taxonomies | One item per [taxonomy](taxonomies.md) (Categories, Tags), with how many terms it has. Only on a site that declares taxonomies |
| Layout | **Navigation**, **Footer** |
| Settings | **Site**, **Design**, **SEO**, **[Redirects](#redirects)** |
| Developer | **[Site status](#site-status)** |

An item opens its [full-screen view](#full-screen-views) over the page. On the page, the content type of the open document is highlighted. **Collapse** at the bottom (Ctrl+\\ or Cmd+\\) turns the column into an icon rail with a tooltip on each icon. The choice is kept in `localStorage` as `bearminion:shell-nav-open`. In the [online editor](hosted-editor.md), the GitHub login of the person signed in sits above Collapse (its first letter in the rail); a click opens **Sign out**, which asks first when there are unsaved changes and discards them. It signs you out of the editor, not of github.com: see [signing out](hosted-editor.md#who-can-edit) for shared computers.

### The top bar

On a site with more than one language, **the language you are editing** comes first, on every screen: its code beside the page's title, with its name on the other screens. Picking another goes to the open page's translation there, or to that language's home page. See [Locales](locales.md).

With the page in view, and that includes the Navigation, Footer, Site and Design sidebars, the left side has:

- **The document's title**, cut short when it does not fit. Hover it for the whole title and the address.
- **Undo** and **Redo**, the same as Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z.
- Between them, **where you are in the undo steps**: `3/4` is three steps to undo and one to redo. Click it for the [list of steps](#history).

In the middle, the [viewport switch](#viewport) picks Desktop, Tablet or Mobile. The right side has:

- **The inspector button**, which shows or hides the inspector (Ctrl/Cmd+E).
- **Commit changes**, with the number of changed files, when [git](#git) is on.
- **Preview** ([details](#preview)).
- **Save** (Ctrl/Cmd+S). It reads **Saved** while there is nothing to save. With unsaved changes, the number beside it opens the list of them, with Save and Discard.

A screen that covers the page (a listing, a taxonomy, Media, History, Redirects, Site status) has its own heading and no page to show, so the title and the steps are gone, and so is Preview. Save appears there while something is unsaved, such as the page you left open. To go back to that page, pick it under Pages, or press Esc. SEO keeps Preview and Save, because Save writes what you change there.

Below 1180px of window width the buttons are narrower, Preview shows its icon only and the language its code only on every screen, and below 1000px the viewport switch is hidden.

### The inspector

The panel on the right edits the open document. It has two tabs, **Page** and **Section**.

It starts at 352px. Drag its left edge, use the arrow keys on it (16px a step, Home and End for the limits), or double-click it to reset. The width stays between 280px and 560px and is kept in `localStorage` as `bearminion:inspector-width`. It starts closed in a window narrower than 1100px, and closes once when the window shrinks past that. Whether it is open, and which full-screen view is up, survive a reload, so a save brings you back to the same place.

#### Page

**Title and slug.** A rename is applied on save, and on a published page **Redirect … to the new address** keeps the old one working ([Redirects](redirects.md)). The home page is a fixed page at `/`: it has no slug to change and no other page can take its place, so to change what visitors see first, edit its sections. A new page's slug is made from its title as you type it (accents are dropped, so `Łódź` becomes `lodz`, and an existing slug gets a number), until you edit the slug yourself. Changing a title later never changes the slug. A site whose addresses must not change can lock this with `pages: { rename: false, delete: false }` in the `bearminion()` options: the slug field becomes read-only and Delete is hidden. Creating pages and editing their content still work. See [Integration](integration.md).

**Status.** Published or Draft. A draft is left out of `astro build`, the listings and the sitemap, and still shows in `astro dev` and the editor. Published is the default and is stored as no `status` at all, so files from before this setting read as published. The 404 page and listing pages are always published, and so are the home page and singles in the site's own language. In another [language](locales.md#what-gets-published) the home page and singles have a status too. A content type with its own `draft` field keeps using that field instead.

**Translations**, on a site with more than one language: the open page in each other language. A linked translation opens with a click. For a missing one, **Add translation** copies the page there as a draft with the title and address you give it, and **Link existing…** links a page that is already there. **Unlink**, at the end of a linked translation's row, takes that translation out of the set; the open page keeps its key, and a page left with a key no other page holds is offered by **Link existing…** again. Adding or linking also writes the open page, so save it first. See [Locales](locales.md).

**Fields.** When the document belongs to a content type with fields of its own (a post's date, excerpt and cover), they follow. An optional field you empty is removed from the file. On an entry's page the starter's header lets you type the title and the excerpt where they are drawn, and a click on the date opens it here. A change made here or by undo shows in the header at once; an empty excerpt stays hidden until it has text. A theme marks such text with `data-field="title"` or `data-field="fields.<name>"`, a date with `data-field-kind="date"`, and text that hides while empty with `data-field-optional`.

**Terms.** When the entry's content type uses [taxonomies](taxonomies.md): a searchable picker per taxonomy: type to find a term (accents and case aside; a term with parents is listed by its path, Culture › Theatre), pick it with a click or Enter, and remove a chosen term with its ×. Where the entry takes one term, a new pick replaces it. In a flat taxonomy (tags), a word no term matches can be added with **Add “…”**: the new term is written with the entry when it is saved, in the same commit or pull request. Categories and other hierarchical taxonomies are added to under Taxonomies, where each term finds its place in the tree. A required taxonomy is marked so, and a published entry cannot be saved without one of its terms; a draft can. A slug the entry names that is no term (a term deleted by hand, a taxonomy the type no longer uses) is shown with **Remove**, never dropped on its own. **Manage …** opens the taxonomy's screen to add a term that is missing. The terms are saved with the entry.

**Sections.** The page's sections in order. Click a row to open it on the Section tab. Hover a row for move up, move down, duplicate, settings and remove, or drag it by its grip. **Add section** opens the section picker.

##### SEO

Whether search engines index the page is set here too: **noindex** in Edit SEO, which also leaves the page out of the sitemap (the 404 page is always left out). The SEO card shows the page as a search result, with the social image as a square thumbnail and badges for what is set (noindex, nofollow, canonical, JSON-LD). Problems with `seo.*` fields are listed on the card.

**Edit SEO** opens a dialog.

![The Edit SEO dialog: a search preview, SEO title, description, canonical and OG image.](images/editor-seo-dialog.webp)

| Field | Notes |
| --- | --- |
| SEO title | Falls back to the page title and the site's title template |
| Description | With a character count |
| Canonical | Optional |
| OG image | The same [image field](#images) as everywhere else |
| noindex, nofollow | Switches |
| JSON-LD | An object, an array, or a pasted `<script type="application/ld+json">` tag. A Format button tidies it. A missing `@context` or `@type` is a warning |

Apply is blocked while the JSON is invalid. The dialog edits a copy: Apply writes one undo step, Cancel or Escape drops the edits. The page scroll is locked behind the dialog without shifting the layout.

#### Section

![The Section tab: the section picker, anchor, layout and content.](images/editor-tab-section.webp)

The tab has three groups, top to bottom:

1. **Section.** The section picker and the anchor.
2. **Layout.** Variant, tone, motion (Site default, On or Off), and top and bottom spacing (None, Half or Full of the section's own padding). Spacing shows only when the theme renders it: its sections carry `data-space-top` (see [Custom sections](custom-section.md)).
3. **Content.** The other options and every prop.

Choices with up to four values are segmented controls, longer lists are selects, and a field with icons (a step's icon) is an icon grid. Props the current options do not use are hidden, such as the poster while a Media section shows an image. Their values stay in the file.

**Anchor.** A lowercase slug, unique on the page. It is suggested from the heading (or the section type) when empty. The section element uses it as `id`. `data-section-id` stays the section id.

**Lists.** Collapsible rows. Drag a row by its grip, or use the up and down buttons: a row you move keeps its place on screen, stays open, and keeps focus on the button, so you can press it again. Each drag shows where the row will land. Remove deletes a row.

**Optional text and buttons.** Clear an optional text field and it is hidden on the page and dropped from the file on save. A button has a Remove control and, once gone, an Add slot. A wrapper whose children are all gone (a section header, an actions row) is not rendered. What defines an item, such as a feature title or a question and its answer, stays required: remove the whole item instead. `section-optional.ts` lists the optional props.

**Links.** Link fields open the same [link control](#links-and-targets) as the Navigation screen.

**Form handler.** A Contact section has no endpoint or key fields. Its settings end with a note about the code behind the form: a warning while `src/forms/contact.ts` does not exist, and once it does, a line saying the form posts to `/api/contact`, is handled by your own code, and has to be tested by hand because BearMinion cannot check it. The note reads the folder each time the section opens, so a new file shows up without a restart. See [Forms](forms/README.md).

Duplicate section and Delete section sit at the bottom and ask for confirmation.

### Full-screen views

A content listing, Media and the settings screens cover the page and the inspector. The navigation and the top bar stay. Esc closes a popover first, then leaves preview, then goes back to the page.

#### Content listings

![The Pages listing: search, status tabs, and a table of pages with their address, status, indexing and last change.](images/editor-listing.webp)

**Pages** lists every page, the home and 404 pages and the site's singles. Every declared multi type has a listing of its own, with its entries and its listing page.

- **New** asks for a title, a slug and the section the document starts from, then opens it. It starts as a draft unless you turn that off.
- **Search** matches the title and the slug, with accents and case aside.
- **All, Published, Draft, Unsaved** filter by status, each with a count. Unsaved is the document open on the page while it has unsaved changes. In a language other than the site's own, a single nobody has written there yet reads **Not translated**.
- Click a column header to sort by it. The default is Last updated, newest first. The time is the file's, so it shows what changed on disk.
- On a site in more than one language, **Translations** shows each other language: green where the page, entry or single is translated, with the translation's title on hover, and **None** (or `DE: none` with more languages) where it is not.
- Hover a row for **Edit**, **Duplicate** (a draft copy called “… (copy)” at `<slug>-copy`), **View** (the page in a new tab) and **Delete**. Select rows with their checkboxes for a bar that acts on all of them: **Publish**, **Unpublish** and **Delete**. Publish and Unpublish write each selected file at once (the status, or the type's own `draft` field). They leave out what has no status to change (the 404 page, listing pages, a single that is not translated and, in the site's own language, the home page and singles) and the open document, whose status is changed on its Page tab. The home and 404 pages, singles and listing pages are never deleted, and a type that turns deleting off has no Delete at all. Deleting asks first and removes the file at once, not on the next save. The open document can be deleted too: the dialog says that its unsaved changes are lost, and the editor then opens the type's list page, or the home page. For published entries the same dialog has **Redirect the old address**, off until you tick it, to send its visitors to another page.
- Ten rows a page.

A listing page and a single are marked `listing` and `single`: their content is edited like any page, but their address is set in the content model. A listing page also has a **Description**, shown under its title above the list; its sections come under the list. On a term's archive address the editor opens the taxonomy's **archive template**: its sections (under the list) and shared SEO apply to every term's archive, while the title and description are the term's, edited under Taxonomies. See [Taxonomies](taxonomies.md). Unsaved drafts, undo steps and saved versions are kept per document, so the page `contact` and the post `contact` never mix.

#### Taxonomies

![A taxonomy's screen: its terms with how many entries use each.](images/editor-taxonomy.webp)

A taxonomy's terms, each parent followed by the terms under it, with how many pages and entries of this language use each ("Used by 3 entries", "Not used"). Beside the title, **Archive pages** or **No archive pages** says whether terms have pages of their own; the line under it says which content types use the taxonomy and how, with the archive's address. Where terms have archive pages, the list shows each term's **SEO**: **Custom** (set on its screen, with `noindex` when it is not indexed) or **Auto** (from its title and description), and a term's **View** opens its archive. On a site in more than one language, **Translations** shows each other language: green where the term is translated, **None** (or `DE: none` with more languages) where it is not, with the translation's title on hover. Where the taxonomy has archive pages, **Edit** or a term's title opens the term's archive page, with the taxonomy current in the navigation: its Page tab is where the term is edited (below). **New**, and any term of a taxonomy without archive pages, opens as a screen of its own, like the site settings, with **‹ Categories** above its title to go back; a new term with an archive opens on it once saved. What every archive of a taxonomy shares (title and description patterns, the social image, indexing, JSON-LD) is set in Settings → SEO, under **Archive SEO**, and written at once; the canonical is each archive's own. Its cards: **Term** (title, a description and, in a hierarchical taxonomy, a parent: at most three levels, terms that would go deeper are not offered); where the taxonomy has archive pages, the slug and an **SEO** card like a page's: the archive's search result, and **Edit SEO** opening the same dialog with every setting a page has (SEO title, description, canonical, OG image, noindex, nofollow, JSON-LD); an empty SEO description falls back to the term's. Apply hands the SEO to the screen. A change marks the top bar **Unsaved**, and the editor's **Save** (⌘S) writes the term, as it does a page or the site settings; leaving with changes, by **‹ Categories** or the navigation, asks first. On a site with more than one language the screen shows the term's **Translations**: the term in each other language, **Add translation** (a copy at the top level of that language's terms), **Link existing…** to a term there that has no translation yet, and **Unlink** on a translation's row. An archive page's Page tab is the term's: **Archive · <title>** with its fields, its SEO, the **Shared sections** of the archive template (every archive shows them, under its list) and, under them as on every page, its **Translations**; the editor's **Save** writes the term and the template together. Its SEO preview shows what the archive is built with: the shared Archive SEO, then the term's words, then the term's own SEO, with noindex from any of them; and the language picker goes from a term's archive to its translation's. A hover on a term shows **Edit** and **Delete**. Ticking terms shows a bar with **Delete** for all of them: the confirmation names the ones that stay (a term entries use, a parent with a term under it that is not deleted too), and a parent goes after the terms under it. Changing a title never touches an entry. A term that entries use is not deleted, given a new slug or moved to another parent: a dialog names the entries.

The **key** is the term's slug, the part entries store. It is made from the title when the term is created and never changes with the title afterwards. It is shown only when the taxonomy has archive pages, where it is the term's address.

A term that pages or entries use is not deleted, and its key does not change: the editor says how many use it and lists them, so you can choose another term for them first. A term with terms under it is not deleted either. In the hosted editor's pull-request mode the count leaves out edits still waiting in open pull requests, and the screen says so.

#### Media

![The Media screen: a search, and a grid of uploaded images, each with where it is used.](images/editor-media.webp)

Every uploaded image in `src/assets/uploads`, with where the saved content uses it ("Used on Home page › Hero") or "Not used". Pages and site settings of every language count, and so do taxonomy archive pages and terms; a use that is only in your unsaved edits is marked "not saved yet". **Upload**, or images dropped anywhere on the screen, adds them. The same rules as the [image picker](#images) apply.

**Grid** or **List**: the list adds each file's size and when it changed (online, GitHub does not say when). The choice is kept in `localStorage` as `bearminion:media-view`. A large library is shown in parts, so its files are not all loaded at once: the grid starts with 40 images and **Load more** adds 40, with the number left on the button; the list has ten rows a page, like the [content listings](#content-listings). After an upload, the view goes to where the new image is.

**Search** looks for every word you type in the file name and in the library's alt texts, of every language, with accents and case aside: `lodz office` finds the picture described as "Our office in Łódź". The grid, the list, the arrows of an image's window and **Select all** then go through what was found. Typing clears the ticks, so **Delete selected** never takes an image you do not see, and an upload clears the search.

**One image.** Click a picture or its name for its window: the whole picture, its type, dimensions, size and date, its path with a Copy button, and every place that uses it with the alt text it has there. A place opens its page. The arrows, on screen or on the keyboard, go through the images the screen lists; Escape closes the window. Replace everywhere and Delete are here too.

**Alt text.** The window keeps an alt text for the image, one per language of the site. Picking the image anywhere fills it in, and it can be changed there: the right words depend on the place, so each place has its own copy. When some places have no alt text of their own, a tick (on by default) writes it there as well, with the library's in one commit or pull request. "No alt text of their own" means empty, the word "Image" that the editor wrote before 1.32, or the library's text from before you changed it; words written for one place are never replaced. Removing the text from the library leaves the pages as they are. The texts live in `content/media.json`, and `content/media.<code>.json` for another language. Only the editor reads them.

**Deleting.** An image nothing uses can be deleted from its card. To delete several, tick them (or **Select all**, which ticks only the images shown) and press **Delete selected**: one question for all of them, which also names the ones that are used. Those stay.

**Replace everywhere**, on an image that is used, is the way to retire it. Pick or upload another image, check the list of places, and every one of them shows the new image: pages, entries, singles, listings, taxonomy archive pages and terms, and the site settings, in every language. It is saved at once, not on the next Save, and your unsaved edits to the open page stay. Fit and position are not touched. The alt text goes with the picture: where a place had none of its own, or the library's for the old image, it gets the library's for the new one. When the library has none, the old image's text is removed there, and the dialog says in how many places; write one in the new image's window to fill them in. Words written for a place stay, so check that they fit the new image. A place that cannot be saved without an alt text, such as a Gallery picture, keeps the old one, and a message names it. The old file stays in the library as "Not used", and can then be deleted.

Online, a replace or a saved alt text is one commit. In pull request mode both go to one pull request (branch `bearminion/media`), and Media goes on showing the pages as they were until it is merged. Pages that exist only in another open pull request are not changed.

#### Site status

For the developer: what the site runs and what can be added, with each command next to a Copy button. Nothing is installed from the editor; the commands run in the project folder.

- **The status card**: the installed `bearminion` and whether it is the **Latest release** (the screen asks npm, `registry.npmjs.org/bearminion/latest`; with a newer one it says **Update available** and offers `npm install bearminion@latest`), then the verdict, such as "All 17 sections up to date" or "2 of 15 sections need attention · 2 not installed", with `npx bearminion status`.
- **Installed sections**, compared with the release the way [`bearminion status`](cli.md#see-what-is-out-of-date) does. Healthy sections carry no badge. Those that need attention come first, with a note and a command: **Out of date** (`npx bearminion@latest add <name>`) and **Changed** where you and the release both changed files (`npx bearminion add <name> --diff`). A section you changed that the release did not is marked **Changed** with nothing to do; a section the site defines itself is **Your own**.
- **Site files**: the starter's files outside the sections (layouts, header, footer, page routes, `src/lib`), compared the same way. Those that are not this release's are listed, with [`npx bearminion@latest add site-files`](cli.md#update-the-site-files) when some are out of date. A newer `src/styles/global.css` has a note of its own, with `--styles`: it sets how your site looks, so an older one is kept and does not count as out of date.
- **Not installed**: the release's sections the site does not have, with `npx bearminion add <name>`. The group is always there: with every section installed it says so.
- **More to add**, beside them: the hosted editor (`add hosted --install`), a blog, a content type, a taxonomy (`add taxonomy <id> … --to <type>`, for the site's first type with a listing, with the taxonomies the site has listed), a form handler and another language (`add locale <code>`, with the languages the site has listed). Each has a **Docs** link to the page that sets it up. The editor does not tell whether these are set up already.

In the hosted editor there are no files to compare, so **Site files** is left out, the installed sections have no badges (except **Your own**) and the card points to `npx bearminion status`. **Not installed** lists the release's other sections, read from the package when the editor was built.

#### Settings screens

Navigation, Footer, Site, Design and SEO are one screen each, with every group as a card. The file each screen writes is named under its title.

#### Navigation

![The Navigation screen: brand, header layout and the link list.](images/editor-tab-navigation.webp)

- **Brand.** The name, or a logo image with a height slider.
- **Header layout.** Variant, tone, sticky and, when the theme offers it, **Full-screen mobile menu**: the menu on small screens covers the whole screen instead of dropping down under the header.
- **Links.** Drag a row to reorder or nest it, indent and outdent, and pick a link target. Nesting stops at `MAX_NAV_DEPTH` (3): a top-level link, a child and a grandchild.
- **Buttons.** Up to two header buttons.

##### Links and targets

The same link control edits header links, header buttons, footer links, and button and plan links. It offers:

- existing pages
- `#anchor` on the current page
- `/page#anchor` on other pages
- a custom URL

An internal link to a missing page or anchor shows a warning. It does not block saving.

#### Footer

![The Footer screen: layout, text, legal line, badge and columns.](images/editor-tab-footer.webp)

- **Layout.** Variant and tone.
- **Text.** Footer text, the legal line and the badge (shown in every layout), and a **Powered by BearMinion** switch. It controls the small link to bearminion.com in the footer's bottom row. Turn it off to remove the link.
- **Columns.** Up to three. Add and remove columns, drag a column by its header to reorder, and drag a link onto another column to move it. Each drag shows what a drop will do.

On the page, the columns stack on small screens, left-aligned: 1 column, then 2 from 416px of footer width, then 3 from 640px. From 896px they sit in a row on the right edge of the footer.

The footer also carries a small “Footer” bar with a settings button that opens this screen.

#### Design

![The Design screen: three seed colors, the color mode and the contrast check.](images/editor-tab-design.webp)

**Seed colors.** Three: brand, neutral and link. Plus the color mode. Tone palettes and dark mode are derived from them (`theme.colors` in `site.json`, `#rrggbb`).

**Contrast.** Text on fills picks near-black or near-white by contrast. Links are moved to 4.5:1. The screen lists any text pair still under WCAG AA. The page previews the palette live.

**In the page.** The layout injects `themeCss(site.theme.colors)` as `<style id="bm-theme">`. A site without colors ships nothing extra.

**Override individual colors.** The Advanced switch replaces any token per mode and tone, via `theme.colors.tones.<light|dark>.<tone>.<token>`. Tokens are background, text, muted text, surface, accent, text on accent and link. The border follows the text color. The same contrast panel checks overrides. A color that is part of a pair under 4.5:1 shows the lowest ratio on its own row (hover it for the pairs), the Light/Dark and tone tabs holding such a pair carry a dot, and a line of the summary opens its mode and tone.

Turning the switch off sets `theme.colors.customTones` to `false`: the overrides stay in the file but are not applied.

The editor's own colors are separate and unaffected.

#### Site

| Group | Fields |
| --- | --- |
| Identity | Name (with style buttons for the selected text and a wordmark preview), URL, favicon |
| Analytics & scripts | Raw snippets for the page head and the end of the body |
| Cookie banner | A switch, a **Count visits without cookies** switch (Google's advanced Consent Mode), and a dialog for the banner's text and privacy policy link |
| Theme | Options from `siteOptions` |

Analytics snippets run on your live site only: not in dev, and not on Vercel or Netlify previews. See [Analytics](getting-started.md#analytics) for how the template decides, and the `BEARMINION_ANALYTICS` override. With the cookie banner on, which is the default, they also wait until the visitor accepts, except the head snippet in advanced mode: see [Cookie banner](getting-started.md#cookie-banner).

#### SEO

![The SEO screen: search defaults, indexing and the structured data every page carries.](images/editor-seo.webp)

| Group | Fields |
| --- | --- |
| Search defaults | Title template, description, OG image |
| Indexing | **Allow search engines** and **Generate sitemap.xml** |
| Structured data · every page | The JSON-LD every page carries, one card per block |
| Archive SEO | Per taxonomy with archive pages: title and description patterns, OG image, noindex, nofollow and JSON-LD, written at once |

**Archive patterns.** Archive SEO's **Title pattern** and **Description pattern** are text with placeholders in braces, filled per term: `{title} – articles`, where `{title}` and `{description}` are the term's. An archive uses them while its term has no SEO title or description of its own. A placeholder with nothing behind it becomes empty, and the separator it leaves at either end is dropped.

**Indexing.** Turning off Allow search engines (`seo.robots: false` in `site.json`) adds `noindex` to every page and makes `robots.txt` disallow the site. Turning off Generate sitemap.xml (`seo.sitemap: false`) leaves the sitemap out of the build and the `Sitemap:` line out of `robots.txt`. Both are on by default, and only `false` is stored. The starter's `src/components/seo/Seo.astro`, `src/pages/robots.txt.ts` and `astro.config.ts` read them; a site created before these switches existed has its own copies of those files, so see [Update a site to the Indexing switches](#update-a-site-to-the-indexing-switches).

**Structured data.** One collapsible card per block, named by its `@type` and `@id`, with a `valid`, `warning` (no `@context` or `@type`) or `error` (not valid JSON) badge. A card takes an object, an array, or a pasted `<script type="application/ld+json">` tag, the same as the page SEO dialog, and **Format** tidies it and splits an array into one card per block. A valid edit goes into the draft as you type; while a card is broken the draft keeps its last valid version. The meter counts the blocks (10 at most) and their size (50 KB at most). A page with its own JSON-LD replaces only the generated WebPage block, and a page block with the same `@id` wins over the site's.

**Generate Organization and WebSite** fills both blocks from the site name, address and language (`en` when none is set). It never runs by itself. Blocks that already have the same `@id` are replaced and every other block is kept, so you can run it again after renaming the site. A logo is added only when the brand logo is a full `https://` address, because an uploaded image gets its public address when the site is built. Paste a `"logo"` URL by hand otherwise. While the site address is still `https://example.com`, the screen warns you before you generate. There is no `SearchAction`: Google no longer shows the sitelinks search box, so the markup would have no effect.

##### Update a site to the Indexing switches

A site created before these switches existed keeps working as it was: the switches are stored, but its own files do not read them yet. To have them take effect, make three small changes:

1. In `src/components/seo/Seo.astro`, count `site.seo.robots === false` as `noindex`:

   ```ts
   const noindex = page.seo.noindex || site.seo.robots === false
   const robots = [noindex ? 'noindex' : 'index', page.seo.nofollow ? 'nofollow' : 'follow'].join(', ')
   ```

2. In `astro.config.ts`, leave the sitemap out when it is turned off:

   ```ts
   ...(content.site.seo.sitemap === false ? [] : [sitemap({ filter: createSitemapFilter(routes) })]),
   ```

3. In `src/pages/robots.txt.ts`, read both switches. The starter's file is:

   ```ts
   import type { APIRoute } from 'astro'
   import { getSite } from '../lib/content'

   export const GET: APIRoute = async ({ site: origin }) => {
     const { seo } = await getSite()
     const lines = ['User-agent: *', seo.robots === false ? 'Disallow: /' : 'Allow: /']
     if (seo.sitemap !== false) lines.push(`Sitemap: ${new URL('sitemap-index.xml', origin ?? new URL('https://example.com')).href}`)
     return new Response(`${lines.join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
   }
   ```

Page status needs no change in your files: drafts are left out by `siteRoutes`, which the starter's routes and sitemap already use.

#### Redirects

Old addresses of the site and where each goes now, in `content/redirects.json`, as a list like the [content listings](#content-listings): search over both addresses, ten rows a page, a click on a column header to sort, checkboxes to delete several at once. It opens with the newest added first. The date says when a row was **Added** until it first changes, then when it was **Updated**; hover it for both.

**New**, and **Edit** on a row, open a dialog that writes the row when you press its **Save**, apart from the editor's own Save. **To** lists the published pages and narrows as you type; a link can be typed or pasted. **Type** says whether the move is permanent or temporary ([which to pick](redirects.md#permanent-or-temporary)). A row that cannot work is refused with the reason. One that stopped working since is marked in the list, and **Not working** shows only those. Redirects are published with the next build. The tooltip at the top right says which hosts answer them by themselves, and the line beside it says when Vercel still needs its file ([How your host answers](redirects.md#how-your-host-answers)).

### Viewport

Desktop is the page itself, where you edit. **Tablet** (820px) and **Mobile** (390px) show the same address in a frame of that width, with the unsaved draft, so the site's own media queries apply. Nothing in the frame is editable and its links do not navigate; switch back to Desktop to edit. The inspector stays beside the frame, and its edits show in the frame a moment later.

## Images

Every image field is the same control: sections, logo, OG images.

- An empty slot, or a thumbnail with the file name.
- Alt text (not on OG images), marked **required** where the page cannot be saved without one, as in a Gallery, and **recommended** elsewhere: leave it empty only for a picture that is pure decoration. A section or content type of your own decides with its schema (`alt: z.string().min(1)`). Picking an image fills in the one [Media](#media) keeps for it, and leaves the field empty when there is none. Changing the image keeps an alt text you wrote for this place.
- A **Caption**, for pictures in a list that allows one, such as a Gallery. It shows under the picture in the lightbox, and an empty caption shows the alt text instead.
- Fit (Cover, Contain, Auto) and Position (a 3×3 grid, disabled for Auto) for images that sit in a frame. Not for logos.
- Change image and Remove.
- **Show in section** for images that sit in a section. Off writes `hidden: true`, which removes the image and its frame from the page while the file and alt text stay.

Click the slot, or Change image, to open the picker. On the page, click an image slot (the image, its frame or an empty placeholder) to open the same picker over the page. The [Media](#media) screen shows the whole library.

![The image picker with the Upload and Library tabs, and a search over the library.](images/editor-image-picker.webp)

- **Upload.** Drop a file or click to browse. New files go to `src/assets/uploads` and show in the library immediately.
  - **Size limit.** An image over the limit (5 MB by default, `maxImageBytes`) is refused in the browser before anything is uploaded, and the message gives its size and the limit.
  - **Conversion.** With `imageConvert` set in the `bearminion()` options, the editor scales a wide image down to `maxWidth` and saves it as WebP before it uploads, so a 12 MB phone photo arrives as a few hundred KB. Re-encoding also removes the photo's metadata, including the GPS position, and applies its rotation. A GIF is never converted, an image that would come out larger is kept as it is, and a browser that cannot encode WebP uploads the original. See [Integration](integration.md).
- **Library.** Pick an upload, or delete one from disk after a confirm. **Search** finds images the way [Media](#media) does; Escape clears it first, and closes the picker after that. The tab starts with 24 images, and **Load more** adds the next. An image that saved content still uses cannot be deleted, and the error names where it is used.


### Videos

A Media section's **Video** field takes a YouTube or Vimeo link, a link to a video file, or a path in `public/`. Under it the editor says what the link is, or why it will not play (a page link, for example). While the field is empty it reminds you that a YouTube or Vimeo link works as it is. **Upload a video file** saves an `.mp4`, `.webm`, `.mov` or `.ogv` to `public/videos` and fills the field with its address, such as `/videos/demo-1a2b3c4d.mp4`. **Uploaded videos** lists the ones already there. The default limit is 50 MB (`maxVideoBytes`), and above 10 MB the editor warns that the file will be slow to load. Video bytes are checked against the file type, not the name. A video a saved page still links cannot be deleted from the API (`409`).

Hovering a section image at least 260 × 64 px shows a bar with Fit, Position and Change.

An image whose file is gone shows a Missing image placeholder on the page and File not found in its field. Saving fails until you choose another image.

In dev, a `src/assets/` path that is not in the eager `import.meta.glob` is rendered as a plain image whose URL is `/__bearminion/assets?src=...`. That route only serves a file inside `src/assets` or the uploads directory, and only to localhost. Production builds do not include the route. They still resolve the path with the glob and Astro `<Image>`, and they still fail the build when the file is missing.

## Preview

**Preview** in the top bar hides the navigation, the inspector and every outline and bar, so the page looks as visitors see it across the whole width. A slimmer bar stays, with the [viewport switch](#viewport) to see the page at a tablet's or a phone's width, and **Exit preview**; Esc does the same. Preview starts at the width you were on. Preview mode survives a reload until you leave it.

## Save, drafts and history

### Drafts

Edits stay in an in-memory draft.

- Text you type on the page changes the DOM immediately.
- Tone, motion and spacing update the `data-*` attributes on the section, so the existing CSS repaints it.
- A variant change, a section you add, duplicate, move or delete, any value you type in the inspector, and a value with no text of its own on the page (a video link, a section option, an optional field filled or emptied) go to `POST /__bearminion/api/preview`. The page shows an inspector edit about a fifth of a second after you stop typing.

The dev server validates that JSON, renders the page sections with Astro's container API through the Vite SSR module runner (the theme's `defineThemePreview` module, `/src/lib/render-preview.ts` by default), and returns HTML. The overlay replaces `main#content`, runs any script in the new markup that the page has not loaded yet, and dispatches `bearminion:preview` so scripts already on the page can bind the new nodes. The response is not written to disk.

Header, navigation, footer and other `site.json` fields appear after you save and reload. The first time one of those changes, the editor asks you to save and reload now or keep editing. The notice stays while the site draft is dirty.

### Save

Save in the top bar, or Ctrl or Cmd+S, is the only way to write the draft to disk. It sends the page and the site in one `POST /save`.

- The server validates both, including a rename, before it writes anything. Then it writes them together. The page reloads only after that succeeds, and comes back at the same scroll position, view and inspector. Opening the address anew (typed, a bookmark, after signing in) starts on the page instead.
- A validation error stays on the page. The inspector and the open full-screen view list the field errors, repeated next to the matching control.
- Closing or reloading the tab with unsaved edits triggers the browser's beforeunload warning. When `astro dev` wants to reload the page, because a file changed outside the editor, the editor asks itself: Save, Cancel or Discard. What you do in a list or in Media (Duplicate, Publish, Delete, Replace everywhere) asks nothing and keeps the edits.
- Save does not create a git commit. Use **Commit changes** in the top bar ([git](#git)).

The number beside Save opens the list of what differs from the files, field by field, with Save and **Discard**. Discard asks first, then reloads the page and the site from disk.

A content-file change, a Vite full reload, a link to another page, or a document opened from a listing goes through the same choice when the draft is dirty: save and reload, discard changes, or cancel.

### Autosaved drafts

While a draft differs from the last saved JSON, the editor stores it in `localStorage` after about 500ms.

- Keys are `bearminion:draft:<projectId>:page:<slug>` and `bearminion:draft:<projectId>:site`.
- `projectId` is a hash of the dev server root and the site name, so two projects on the same localhost port do not share drafts.
- Each record stores the draft, a timestamp and a hash of the on-disk JSON it was based on.
- Drafts older than 14 days are removed.
- If storage is disabled or full, the editor keeps editing and skips the autosave.

When you open a page with a stored draft, a banner says “Unsaved changes from <relative time>” and offers Restore or Discard. If the file changed after the draft was based on it, the banner also says so. Restore and Discard still work. A successful save or Discard clears the stored draft.

Another tab that saves the same page raises “Another tab saved this page.”

### History

**Undo history**, between Undo and Redo in the top bar, lists the steps of the open document and the site settings: every settled edit is a step, and a burst of typing is one. Pick a step to go back to it, or forward again; it is the same as pressing Undo or Redo that many times.

- The steps are kept in the tab's `sessionStorage` (`bearminion:undo:<projectId>:<document>`), one stack per document. They survive a reload, a save and a visit to another page, and are gone when the tab closes. Another tab has its own.
- Coming back to a document records it as it is now, so the first Undo returns to where you left it.
- Each document keeps up to 100 steps and about 1 MB; the oldest go first, and the least recently used documents go when the tab's storage is full. With storage blocked, undo still works until the next reload.

**History** in the navigation is the repository's commits that changed the content, the uploads, the videos or a [collection](collections.md); commits of code only are left out, and so are the code files of a commit that changed both. The screen has:

- The commits, newest first, with their message, short hash, author and time. In a hosted editor with `mode: 'pr'`, the saves on open `bearminion/*` pull requests come first, marked **not published**.
- The commit you pick, file by file: for a page or `site.json` the fields it changed, the way **Unsaved changes** shows them; for other text files the changed lines; for images, before and after. A merge shows what it brought into the branch.
- **Undo changes…**, which takes back what the commit did, all of it or a part.

In a project that is not in a git repository the screen says so.

#### Undo a commit

**Undo changes…** opens **Choose what to undo**: every change of the commit with a checkbox, under the file it is in. Each one shows what the file says **now**, crossed out, and what it says **after the undo**: the value from before the commit. The rest of the file stays as it is, so edits made after the commit are kept. A file leaves some settings out while they are as usual, and the window says those in words: a page without a status is `published`, and search engines and the sitemap are `on`.

- **Ticked from the start:** everything that is still as the commit left it. **Select all** ticks the same.
- **Never ticked for you:** a value that was edited again since (in its own group at the bottom, **Changed since**, as undoing it loses the newer value), an undo that deletes a page the commit made (marked **Deletes it**), and one that publishes a page that is a draft now (marked **Publishes it**). So when a commit changed a text and set the page to draft, undoing it takes the text back and the page stays a draft, until you tick its status too.
- **No checkbox:** what is undone already, and what cannot be undone, with the reason. A page does not come back to an address another page has by now, a page lock (`pages.delete`, `pages.rename`) holds here too, and an image the commit added stays in the library, where Media deletes it.
- **One checkbox for what belongs together:** an image with its alt text and position, a heading with its formatting, a link with its label, a whole list, a whole Markdown file (only while nobody changed it since).
- **A page the commit deleted or moved** comes back to its address, and the redirect written with it goes. Redirects that led to an address the undo takes away follow the page, or go with it. Images the content needs again and that were deleted since come back too.

**Undo 4 changes** makes **one new commit**, `Undo 4 changes from a1b2c3d`, which can be undone like any other. Nothing in the history is rewritten. Before it is written, the result goes through the checks of a save, and nothing is written when one fails.

- With unsaved edits in the open page or the site settings, the editor asks about them first: Save, Cancel or Discard.
- Locally with `git` on, a file with changes that are not committed cannot be undone until they are. With `git` off, the files are written and the commit is yours to make.
- In a hosted editor with `mode: 'pr'`, the undo goes to the page's own pull request, and is published when that is merged. A commit that changed several pages is undone in one shared pull request (`bearminion/edits`); a page with an open pull request of its own is then left out, and says so. A commit still waiting on a pull request is undone in that one.

### Git

`bearminion({ git: true })` enables `GET /git` and `POST /git/commit` (`{ message, paths? }`).

- Only changed files under `contentDir` and `uploadsDir` can be committed.
- Git runs without a shell, and there is no push.
- With `git` off, or outside a repo, the editor hides Commit changes.
- [History](#history) reads the commits whenever the project is in a git repository, whatever `git` is set to.

## Keyboard shortcuts

| Keys | Does |
| --- | --- |
| Ctrl/Cmd+S | Saves the page and the site |
| Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z | Undo and redo, outside a text field |
| Ctrl/Cmd+E | Shows or hides the inspector |
| Ctrl/Cmd+\\ | Collapses or expands the navigation |
| Esc | Blurs the field you are editing. Then closes, in order: a dialog or popover, a confirmation, the link popover, the format bar, the add-section picker; leaves preview; and goes back from a full-screen view to the page |
| Left, Right | Moves between the inspector tabs when focus is on the tab list |
| Arrow keys, Home, End on the inspector's edge | Change the inspector width |
