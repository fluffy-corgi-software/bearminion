---
title: Update your site
description: "npm update moves the bearminion library, not the files your site was created with. How to bring both up to date: install the release, run status, add what it names, check and commit."
---

A BearMinion site has two parts that update separately:

- **The library**: the `bearminion` package in your `package.json`. It holds the editor, the content model and the Astro integration. `npm install` updates it.
- **Your site's own files**: the sections, components, `src/lib` helpers and page routes that were copied from the starter when the site was created. They are your code from then on, so no package update changes them. A release that fixes one of them, such as a section that draws differently, only reaches your site when you copy the new version in.

The commands below do that copying. They replace a file only when you never changed it, so your own edits are never lost. Your stylesheet, `src/styles/global.css`, stays even then: it sets how the site looks, and [you ask for a new one](#your-stylesheet).

## Update

Run these in your site's folder.

1. **Commit first**, so git is the undo.

2. **Install the latest release**:

   ```sh
   npm install bearminion@latest
   ```

   With pnpm, yarn or bun: `pnpm add bearminion@latest`, `yarn add bearminion@latest`, `bun add bearminion@latest`.

   A site made before 1.27 that wants a second language runs `npx bearminion add locale --files-only` once ([Locales](locales.md#upgrading)).

   A site made before 1.28 that wants archive pages for its categories or tags runs `npx bearminion add taxonomy --files-only` once, or simply `npx bearminion add taxonomy <id> ...`, which does it first ([Taxonomies](taxonomies.md#updating-a-site-made-before-128)).

   A site on Vercel made before 1.30.1 runs `npx bearminion add redirects` once, so Vercel answers the [redirects](redirects.md#vercel) made in the editor itself. The `vercel.ts` of 1.30.0 can fail a deploy over a redirect to an address with `:` or `(` in it; the same command replaces it.

3. **See which of your files are behind**:

   ```sh
   npx bearminion status
   ```

   It compares every file of your sections, and the starter's files that belong to no section (layouts, header, footer, page routes, `src/lib`, `global.css`), with the release you just installed. It writes nothing. Each file is `current`, `outdated` (you did not change it, the release did), `missing` (new in this release, and your site needs it), `edited` (you changed it, the release did not), `conflict` (both changed it) or `differs` (it is not this release's, and the site has no lock file to say who changed it). The full list is in [The command line](cli.md#see-what-is-out-of-date).

4. **Bring them up to date** with the commands `status` prints at the end, for example:

   ```sh
   npx bearminion add features hero media text-image   # sections
   npx bearminion add site-files                       # everything outside the sections
   ```

   They write the missing files, replace the outdated ones and leave everything else alone. If one lists npm packages the files now need, run the install command it prints, or pass `--install`.

   Update the sections in one go, as `status` prints them. They share the type, the spacing and the buttons, and a page with some sections of this release and some of an earlier one can mix two looks. `add` names the ones it leaves behind.

5. **Look at the files you changed.** A section with a `conflict` or `differs` file is left out of that command, because `add` would stop on it:

   ```sh
   npx bearminion add media --diff        # how your file differs from this release
   npx bearminion add media --overwrite   # take this release's file and drop your changes
   ```

   Merge the release's change into your file by hand when you want to keep your edits.

   `add site-files` stops on such a file too, before it writes anything. `--skip-changed` updates all the others and leaves yours to merge:

   ```sh
   npx bearminion add site-files --diff --dry-run   # what the release changed in the files you changed
   npx bearminion add site-files --skip-changed     # update the rest
   ```

   The updated files may rely on a change in the one you skipped, so merge it before you build. `status` goes on listing a merged file, because it is not the release's copy.

6. **Check and commit**:

   ```sh
   npx astro check
   npm run build
   ```

   Open the site with `npm run dev`, look at the pages that use the updated sections, and commit.

## Your stylesheet

`src/styles/global.css` holds your site's fonts, colours, corners and spacing. A release can redraw it, and an update should not redraw your site without asking, so every command leaves it alone, whether you changed it or not. When the release has a newer one, `status` says so.

```sh
npx bearminion add site-files --diff --dry-run   # how yours differs from this release's
npx bearminion add site-files --styles           # take this release's
```

`--styles` replaces a stylesheet you never changed and stops on one you did: merge what you want by hand, or pass `--overwrite` to take the release's and drop your changes. Nothing else needs the new one. The other files of a release work with an older stylesheet.

## What the commands do not update

`add site-files` covers every file the starter ships under `src/`, except the ones that are yours from the start. No command replaces these, and `status` does not list them:

| Files | |
| --- | --- |
| `src/lib/content-model.ts`, `src/lib/types/`, `src/lib/taxonomies/`, `src/components/organisms/site-definition.ts` | What your site declares. `add type`, `add taxonomy` and `add locale` add lines to them and never replace them |
| `src/components/sections/definitions.ts`, your own sections | Yours |
| `src/i18n/` other than `en.json`, `src/assets/uploads/` | Your translations of the theme's texts, and your images |
| `src/dev/`, Storybook's `*.stories.ts` | Tools for working on the starter; your pages do not use them |
| `astro.config.ts`, `package.json`, `AGENTS.md` and everything else outside `src/` | Yours. The release notes say when one needs a new line. `vercel.ts` is updated by `npx bearminion add redirects` |
| `content/` | Nothing to do. When a release changes the content format, the site reads old files as they are and the editor rewrites each one in the new format the next time it saves it (see [Content files](content.md)) |

A starter file you deleted stays deleted: `status` calls a file missing only when another file in your site uses it.

The release notes in [`CHANGELOG.md`](https://github.com/fluffy-corgi-software/bearminion/blob/main/packages/editor/CHANGELOG.md) say which files a release changed.

## How often

- A **patch** release (1.23.1 to 1.23.2) fixes bugs. When the fix is in a site file, `status` shows it.
- A **minor** release (1.23 to 1.24) can bring new sections, options and fixes to site files.
- A **major** release (1 to 2) can change how sites are built, and comes with its own upgrade notes.

Updating every few releases is fine: `status` and `add` recognise files from any release back to 1.0, so skipping releases does not make updating harder. More on releases and the lock file in [The command line](cli.md#versions-and-updates).
