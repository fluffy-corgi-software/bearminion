---
title: BearMinion documentation
description: "Where to start, and where each part of BearMinion is documented: creating and updating a site, the editor, sections, forms, themes and the API."
---

BearMinion is an Astro website you edit by clicking on it. Your content is plain files in your repository, the editor runs on your computer (or online, for people without a terminal), and what you publish is a static site.

Create a site:

```bash
npm create bearminion@latest my-site
```

Then start it:

```bash
cd my-site
npm run dev
```

Open the address it prints and click any text to edit it. [Getting started](getting-started.md) takes you from there to a live site. You need [Node.js](https://nodejs.org) 22.23.4 or newer.

## Start here

- **[Getting started](getting-started.md)**\
  Create a site, edit it and put it online on Vercel, Netlify or Cloudflare, in a few minutes.
- **[Update your site](updating.md)**\
  Move to a new release: `npm update` for the library, `status` and `add` for your site's own files.
- **[Edit online](hosted-editor.md)**\
  Give editors a web address. They sign in with GitHub, and every save is a commit under their name.

## Edit content

- **[The editor](editor.md)**\
  Every editing feature: inline text, sections, images, drafts, saving, history and git.
- **[Content files](content.md)**\
  The JSON the editor writes, for editing by hand or by script, and how it is migrated.
- **[Locales](locales.md)**\
  More than one language, with a language switcher and pages that can exist in one language only.
- **[Redirects](redirects.md)**\
  Send old addresses to pages that exist, by hand or when a page is deleted or renamed.

## Add to your site

- **[Sections](sections/README.md)**\
  Every section and layout, live, with the options and content each one takes.
- **[Content types](content-types.md)**\
  A blog, a news list or a fixed page, with their own fields, sort order and listing page.
- **[Forms](forms/README.md)**\
  Make the Contact form send messages: hosts, email, spam checks and troubleshooting.
- **[The command line](cli.md)**\
  `npx bearminion add` for sections, forms, content types and the online editor, and `status`.

## Change the look

- **[Build your own section](custom-section.md)**\
  A section type step by step, from an empty folder to the Add section picker.
- **[Building a theme](themes.md)**\
  Section types, the header and footer, fonts, the live preview and content collections.

## Reference

- **[Astro integration and package](integration.md)**\
  The `bearminion()` options in `astro.config.ts`, the entry points, content stores and the hosted entry.
- **[Dev API](dev-api.md)**\
  The localhost API the editor uses, with curl examples.
- **[Markdown collections](collections.md)**\
  Experimental: edit an Astro content collection through the editor API, checked against your Zod schema.

## Already have an Astro site?

BearMinion is built around a site made from its starter: the click-to-edit editor needs your pages built from sections, with a section registry and a site definition passed to `bearminion()`. It does not install into an existing Astro site.

- **Start a new site and move your content in.** Create one with [Getting started](getting-started.md), then rebuild your pages from its sections or [your own](custom-section.md).
- **Bring your Markdown along (experimental).** [Markdown collections](collections.md) edits a collection's Markdown files through the editor API: each save is checked against the collection's Zod schema and changes only the lines you edited. There is no browser editor for it yet, and it needs the starter's setup (sections and a site definition), so it works in a site made from the starter, not in your current one.

## Something not working, or not clear?

A page that is wrong, missing a step or hard to follow is a bug in the docs, and so is a command that does not do what the page says. Tell us:

- **[Open a GitHub issue](https://github.com/fluffy-corgi-software/bearminion/issues/new)** for anything reproducible. Say the page, what you ran, what you expected and what happened.
- **[Write via the homepage](https://bearminion.com/#get-in-touch)** if you have no GitHub account, or it is a question rather than a bug.

Every page also has an "Edit page" link at the bottom, for when you already know the fix.

## How BearMinion is put together

BearMinion is made of three parts: [`bearminion`](https://www.npmjs.com/package/bearminion) (the content model, the Astro integration and the editor), the [default template](../templates/default), a complete site you own after creating it, and [`create-bearminion`](../packages/create-bearminion), which copies that template into a new folder.

The template's own guide covers its components, SEO, Storybook and [adding a section type](../templates/default/README.md#add-a-section-type). [Building a theme](themes.md) and [Astro integration and package](integration.md) are the reference for what the editor expects from a site.
