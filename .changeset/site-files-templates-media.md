---
"bearminion": minor
"create-bearminion": minor
---

Update every starter file with two commands, start new entries from a template, and manage images from one place: their alt text, where they are used, and replacing them everywhere.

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
