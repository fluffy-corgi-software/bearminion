# BearMinion site

The default BearMinion template, created with `npm create bearminion`. Astro and Tailwind render the JSON in `content/`, and while `npm run dev` runs, an inline editor writes that JSON back. `npm run build` writes a static site with no editor in it.

```bash
npm install    # if it was created with --no-install
npm run dev
```

Open the site, click any text to edit it, and Ctrl/Cmd+S to save. Commit `content/` and `src/assets/` like any other code; a host such as Vercel or Netlify builds the site from the repository.

| Script | What it does |
| --- | --- |
| `npm run dev` | Astro dev server with the editor |
| `npm run build` | Static site in `dist/`, no editor |
| `npm run preview` | Serves `dist/` |
| `npm run typecheck` | `astro check` |

This template is yours to change: it is the theme. `bearminion` is the only runtime package from this project, and it reads your section definitions, site definition and theme from `src/lib/content-model.ts`.

## Organisms and sections

| Layer | What it is | Where it lives |
| --- | --- | --- |
| Atoms | Typed primitives: typography, button, image | `src/components/atoms` |
| Molecules | Small compositions of atoms: section shell, section header, media frame, pill | `src/components/molecules` |
| Organisms | Static, site-wide and standalone UI | `src/components/organisms` |
| Sections | Page-content blocks stored in page JSON | `src/components/sections` |

Organisms are Header, Navigation, MobileMenu, and Footer. A modal, a dialog, and a cookie banner belong in this folder too. They are the chrome around every page (or a standalone widget), and they are fed by `content/site.json`.

A new site has the sections `hero`, `steps`, `gallery`, `features`, `text`, `textImage`, `media`, `faq` and `cta`. More are one command away: `npx bearminion add --list` shows them (`logo-strip`, `stats`, `testimonials`, `pricing`, `code-tabs`, `compare`, `changelog`), `npx bearminion add pricing` adds one, and `npx bearminion add form` adds the Contact section with the handler its form needs. Each page entry is `{ id, anchor?, type, variant, tone, motion?, spaceTop?, spaceBottom?, props }`. `spaceTop` / `spaceBottom` (`none`, `half`, unset for `full`) keep none, half or all of the section's own top and bottom padding. `anchor` is an optional lowercase slug, unique on the page, and it becomes the section element's `id`. `data-section-id` stays the section id. `[data-section-id]` sets `scroll-margin-top: 7rem` so a sticky or floating header does not cover the target. `html` uses `scroll-behavior: smooth`, and `prefers-reduced-motion: reduce` forces `scroll-behavior: auto`. Section components are built from molecules and atoms. A section may use an organism when it needs one, such as a modal. The section root carries `data-section-id`, `data-section-type`, `data-variant`, `data-tone`, `data-motion`, `data-space-top` and `data-space-bottom`. Atoms accept a `class` and forward `data-*` attributes, including `data-field`, so the editor can find the text.

Paragraph fields (`sub`, `intro`, `body`, `description`, `quote`, `note`, `thanks`, FAQ answers and Text + Image `points`) are markdown. The template renders bold, italic, inline `code` (a mono chip), links, and paragraphs through `bearminion/rich-text`, escapes every other character, and adds `rel="noopener noreferrer"` on `http` and `https` links.

```text
src/components/
  atoms/        Typography, Button, Image, LogoMark, Emphasis
  molecules/    SectionShell, SectionHeader, MediaFrame, Pill, CommandLine
  organisms/    Header, Navigation, MobileMenu, Footer, plus site-definition.ts (header and footer layouts, limits)
  sections/     one directory per type, plus definitions.ts, shared.ts, SectionList.astro and the generated definitions.gen.ts, components.gen.ts
    hero/         definition.ts (zod schema, defaults, options), wireframe.ts (picker thumbnail), Hero.astro, Hero.stories.ts
    steps/ gallery/ features/ text/ text-image/ media/ faq/ cta/   (and whatever `npx bearminion add` brings)
  seo/          Seo
```

`src/lib/content-model.ts` joins the section definitions and `organisms/site-definition.ts`. `astro.config.ts` passes it to `bearminion()` and `loadContent()`. A section directory holds everything about one type. See [Add a section type](#add-a-section-type) below.

## Add a section type

A section type is one directory under `src/components/sections/` and one command, `npx bearminion sync`. This walks through a `quote` section: a pull quote with an attribution. For a section with a list of items, step by step, see [Build your own section](https://docs.bearminion.com/custom-section/).

**1. The definition** (`quote/definition.ts`). The Zod schema validates the JSON and drives the editor's Content fields; `defaults` is what a new section starts with and must pass the schema.

```ts
import { z } from 'zod'
import { defineSection, richTextSchema, textSchema } from 'bearminion'
import { quoteWireframe } from './wireframe'

export const quoteSchema = z.object({
  quote: richTextSchema,
  name: textSchema,
  role: textSchema.optional(),
})

export type QuoteProps = z.infer<typeof quoteSchema>

export const quote = defineSection({
  type: 'quote',
  label: 'Quote',
  description: 'A pull quote with the name of the person who said it.',
  schema: quoteSchema,
  defaults: { quote: 'A short quote, in the words of the person who said it.', name: 'Alex Morgan', role: 'Role, Company' },
  variants: ['plain', 'card'] as const,
  defaultVariant: 'plain',
  // Props an author may clear. A test checks this list against the schema.
  optional: { props: ['role'] },
  wireframe: quoteWireframe,
})
```

**2. The picker thumbnail** (`quote/wireframe.ts`): rectangles in a 100 × 100 frame, `[left, top, width, height, kind]`.

```ts
import { defineWireframe } from 'bearminion'

export const quoteWireframe = defineWireframe([
  [14, 28, 72, 10, 'title'],
  [14, 44, 60, 6, 'text'],
  [14, 64, 24, 6, 'text'],
])
```

**3. The component** (`quote/Quote.astro`). Put `data-field` on every editable element, with the path into the page JSON, so the editor can find it.

```astro
---
import type { Section } from '../definitions'
import { renderRichText } from 'bearminion/rich-text'
import SectionShell from '../../molecules/SectionShell.astro'

interface Props {
  section: Extract<Section, { type: 'quote' }>
  index: number
  motion?: boolean
}

const { section, index, motion = true } = Astro.props
const field = (path: string) => `sections.${index}.props.${path}`
---

<SectionShell id={section.id} anchor={section.anchor} type={section.type} variant={section.variant} tone={section.tone} motion={section.motion ?? motion} spaceTop={section.spaceTop} spaceBottom={section.spaceBottom}>
  <figure class="section-container">
    <blockquote class="text-3xl" data-field={field('quote')} set:html={renderRichText(section.props.quote)} />
    <figcaption>
      <span data-field={field('name')}>{section.props.name}</span>
      {section.props.role && <span class="text-muted" data-field={field('role')}>{section.props.role}</span>}
    </figcaption>
  </figure>
</SectionShell>
```

**4. Register it** with one command:

```sh
npx bearminion sync
```

It lists every directory under `sections/` that holds a `definition.ts` in two generated files, `definitions.gen.ts` (the schemas, with no `.astro` imports, so `astro.config.ts` and the editor can load them) and `components.gen.ts` (type → component). The names follow the directory: `quote/` exports `quote` from `definition.ts` and `Quote` from `Quote.astro`, and `logo-strip/` becomes `logoStrip` and `LogoStrip`. `SectionList.astro` renders whatever the map holds, so it needs no edit. Do not edit the generated files; commit them. `astro build`, `astro check` and `astro sync` stop with a reminder when they are stale, and `astro dev` warns. `npx bearminion sync --check` is the same test for CI.

The Add section menu lists the types in the order of `order` in `sections/definitions.ts`; a type that is not listed there (yours) comes last, by name.

Restart `npm run dev`. The section appears in the Add section picker, its fields in the inspector, and `npm run typecheck` checks the component against the schema. Add a `Quote.stories.ts` next to it if you use Storybook.

A section from a newer release comes into an existing site with `npx bearminion add <name>`; see [The command line](../../docs/cli.md).

Removing a section type later means deleting its directory and running `npx bearminion sync`. It is safe: pages that still hold it open in the editor with an "Unknown" section you can delete, and `astro build` fails until they are cleaned up.

## Atoms

Design tokens (colors, fonts, and the semantic type scale) are declared in `src/styles/global.css`. Fonts and radii live in `@theme`. The tone colors (`bg`, `fg`, `muted`, `line`, `surface`, `accent`, `on`, `link`) live in `@theme inline`, so a section’s `[data-tone]` variables apply to `text-muted`, `bg-surface`, borders, and the other utilities. Inverse and brand text pairs meet WCAG AA. Atoms use those tokens through Tailwind utilities. Variant styles are built with `class-variance-authority`.

### Typography

`Typography.astro` renders the element named by `as` (`h1`–`h6`, `p`, `span`, `blockquote`, `div`, `li`, `figcaption`).

| Prop | Values |
| --- | --- |
| `size` | `display`, `display-center`, `display-editorial`, `h2`, `h2-lg`, `h3`, `lead`, `body`, `small`, `meta`, `eyebrow`, `mono`, `stat`, plus `xs`–`6xl` |
| `color` | `default`, `muted`, `accent`, `link`, `on` (the active tone) |
| `weight` | `regular`, `medium`, `semibold`, `bold` |
| `font` | `sans` (Bricolage Grotesque), `serif` (Instrument Serif), `mono` (JetBrains Mono) |
| `align` | `left`, `center`, `right` |
| `class` | Extra Tailwind classes, merged with `tailwind-merge` |
| `data-field` | Forwarded onto the element |

### Button

`Button.astro` renders an `<a>` when `href` is set, and a `<button>` otherwise. An `http` or `https` href opens in a new tab with `rel="noopener noreferrer"` unless `newTab` is `false`. `newTab` forces a new tab for any href. `id` and `data-analytics` are forwarded.

| Prop | Values |
| --- | --- |
| `variant` | `primary` (accent fill, optional arrow), `secondary` (inset line), `strong` (foreground on background), `ghost`, `text` |
| `size` | `sm` (2.5rem, used in the header), `md` (3rem), `lg` (3.25rem) |
| `arrow` | Appends a trailing arrow. Primary and text links opt in. |
| `href` | Present for links |
| `newTab` | Opens in a new window and sets `rel="noopener noreferrer"` |
| `class`, `data-field` | Forwarded onto the `<a>` or `<button>` |

Section JSON links are `{ label, href, newTab?, id?, trackingId? }`. The section component chooses the button variant. `trackingId` is rendered as `data-analytics`.

### Image

`Image.astro` uses Astro `<Image>` for files under `src/assets/` and a plain `<img>` for remote `http(s)` URLs. A `src/assets/...` path with no matching file throws at build time, with a message that says to restore the file or choose another image.

`MediaFrame.astro` is the image slot of a section: a frame with an aspect ratio, the image inside, or diagonal stripes and the alt text when there is no image yet. The slot's `data-field` sits on the frame, so the editor outlines and opens the whole frame, empty or not. The logo strip does the same on each logo's list item.

The site's own images (`logo.png`, `favicon.png`, `og.png`, `hero.png`) live in `src/assets/uploads/`, the editor's image library, so they can be picked again after you replace them. The library refuses to delete an image that a saved page or `site.json` still uses.

| Prop | Values |
| --- | --- |
| `src`, `alt` | `alt` is required (it may be an empty string) |
| `aspect` | `auto`, `square`, `video`, `4/3`, `4/5`, `3/2` |
| `fit` | `cover`, `contain` (CSS `object-fit`) |
| `rounded` | `none`, `md`, `lg`, `xl`, `2xl`, `3xl`, `full` |
| `loading` | `lazy` (default) or `eager` |
| `priority` | Loads the image eagerly |
| `sizes`, `widths` | Passed through to Astro Image for local files |
| `class`, `data-field` | Forwarded onto the `<img>` |

## SEO and sitemap

`Seo.astro` reads the page `seo` object and the site defaults in `site.json`. The document title is `seo.titleTemplate` with `%s` replaced by the page SEO title. Description falls back to the site description. The canonical URL is `seo.canonical` when set, otherwise the page path joined to `site.url`. Addresses take the form `build.format` in `astro.config.ts` gives them: `/about/` with `'directory'` (the default), `/about` with `'file'`. Links to the site's own pages are drawn in that form however they were typed. Robots is `noindex` or `index`, plus `nofollow` or `follow`. Open Graph, Twitter, and WebPage JSON-LD use the same title, description, and image. Every block in `site.seo.jsonLd` (usually an `Organization` and a `WebSite`) is emitted on every page, and the generated WebPage then points at them by `@id`. A page that sets `seo.jsonLd` gets those blocks instead of the generated WebPage block only, never instead of the site's. A block with the same `@id` is emitted once, the page's copy winning. One script tag per block. `site.analytics.head` and `site.analytics.bodyEnd` are emitted by `Base.astro` in production builds only, behind the [cookie banner](#cookie-banner) unless it is switched off.

`astro.config.ts` sets `site` from `site.json` and adds `@astrojs/sitemap`. The filter keeps content pages whose `seo.noindex` is false. `content/pages/preview.json` is the sample noindex page: it is built, it emits `noindex`, and it is absent from the sitemap. `src/pages/robots.txt.ts` points crawlers at `sitemap-index.xml`.

Redirects made in the editor (Settings → Redirects) are in `content/redirects.json`. On Vercel `vercel.ts` hands them over; it runs before the packages are installed, so it imports from Node only. On another host you can delete it. See [How your host answers](../../docs/redirects.md#how-your-host-answers).

The style guide at `/style-guide` renders every typography size and button variant. `/variants` renders every section, header, and footer variant. `/section-preview/<section>/<variant>` (such as `/section-preview/text-image/right`) renders one section alone with its default content: the docs show these pages live. They live in `src/dev/` and only `npm run dev` serves them (the `devPages` integration in `astro.config.ts`), so they never reach the built site. Delete that integration and the folder if you do not want them.

## Categories and tags

A content type can file its entries under taxonomies: `npx bearminion add taxonomy categories --hierarchical --to blog --archive category`. Each term is a file in `content/taxonomies/<id>/`, an entry keeps its term slugs in `terms`, and with `archive` each term with entries gets pages at `/blog/category/<term>` (a category under others at its whole path, `/blog/category/culture/theatre`), drawn by `src/pages/[...slug].astro` with `EntryList.astro` like a listing, then the sections of the taxonomy's archive template. An entry's page has `EntryHeader.astro` (its terms link to their archives) and `EntryNav.astro` (previous and next). `getContent()` in `src/lib/content.ts` returns the terms and archive templates. See [Taxonomies](https://docs.bearminion.com/taxonomies/).

## Languages

The site is in one language until you add another: `npx bearminion add locale de`. Each other language keeps its pages in `content/<code>/` and is published under `/<code>/`, with `site.<code>.json` changing the texts and links of `site.json`. `Seo.astro` adds `hreflang` links between pages that share a `translation` key, `createSitemapAlternates` in `astro.config.ts` lists them in the sitemap, and `LanguageSwitcher.astro` sits in the header once `languageSwitcher` is on in `site.json`. A type's `locales` option gives a language its own address segments (`/de/beitraege/hallo`). The theme's own texts (Skip to content, Previous, Next) are in `src/i18n/<code>.json`, read through `src/lib/i18n.ts`. See [Locales](https://docs.bearminion.com/locales/).

## Analytics

`site.analytics.head` and `site.analytics.bodyEnd` are raw HTML snippets (the editor's Site → Analytics & scripts). `Base.astro` writes `head` at the end of `<head>` and `bodyEnd` before `</body>`, and only when `analyticsEnabled()` in `src/lib/analytics.ts` says the build is the live site's:

1. `BEARMINION_ANALYTICS=on` or `off` decides, when set. `1`, `true` and `yes` also mean on; `0`, `false` and `no` mean off.
2. Otherwise a production build is required, so `npm run dev` sends no visits.
3. Vercel (`VERCEL_ENV`) and Netlify (`NETLIFY`, `CONTEXT`) say which deployment is building, so only their production deployments include the snippets.
4. On any other host every production build includes them. Cloudflare Pages and similar hosts do not say which build is a preview. Set `BEARMINION_ANALYTICS=off` in the host's preview environment (Cloudflare lets you set variables per environment), or `on` to test a snippet locally with `npm run dev`.

People who only use the editor never set a variable: steps 2 and 3 cover the usual setup. The snippets are not sanitised, so give write access to `content/site.json` only to people you would trust with the site's code.

## Cookie banner

When snippets are set and `site.consent.enabled` is not `false`, `consentRequired()` in `src/lib/consent.ts` is true and the banner and the footer link render in every build, dev and previews included, so you see what visitors get. Only a build that ships the snippets (the rules above) holds them back; the others have none to hold. On the live build `Base.astro` changes three things:

- **Before any snippet:** an inline script sets Google Consent Mode v2 to `denied` for `ad_storage`, `ad_user_data`, `ad_personalization` and `analytics_storage`.
- **The snippets** move into `<template data-consent-snippet="head|body">`, so they are inert. Nothing in them loads or runs.
- **`ConsentBanner.astro`** is rendered, with a way to reopen it: a footer link (`ConsentLink.astro`, label `site.consent.settings`), or with `site.consent.reopen: "icon"` a fixed rounded cookie icon in the bottom-left corner (`data-consent-icon`, shown only while the banner is closed, labelled by the same text).

`src/lib/consent-client.ts` shows the banner when there is no stored choice, and keeps the choice in `localStorage` (`bm-consent`, 180 days, bump `CONSENT_VERSION` in `consent-store.ts` to ask everyone again). On accept it sends `gtag('consent', 'update', { analytics_storage: 'granted' })`, then rebuilds the held-back scripts into the page, so they run after the update and work for any vendor, not only Google. Withdrawing deletes `_ga`, `_ga_*`, `_gid` and `_gat*` on the host and its parent domains and reloads, because a loaded script cannot be unloaded. Cookies that other tools set are not cleared. The banner has one category, analytics, and Accept and Reject look the same on purpose.

The choice is also kept in a `bm-consent` cookie on the site's own domain (`Max-Age` 180 days, `SameSite=Lax`, `Secure` on https), so sibling sites such as `docs.example.com` read it. The client finds that domain the way Google's `cookie_domain: 'auto'` does: it sets a probe cookie on `example.com` before `docs.example.com`, and the browser refuses public suffixes (`co.uk`, `vercel.app`), so the first domain that sticks is the site's. Localhost and IP addresses keep `localStorage` only. The cookie wins over `localStorage`, so an answer given on another site counts, and a choice stored before this release is copied into the cookie with its date. `BEARMINION_CONSENT_DOMAIN` at build time overrides the domain: `off` keeps the choice to each host, a domain such as `shop.example.com` shares it only there. `consentDomain()` in `src/lib/consent.ts` reads it (any other value fails the build), and `Base.astro` passes it to the banner as `data-consent-domain`.

Consent Mode runs in basic mode by default: before the visitor accepts, no tag loads, so a visitor who rejects sends nothing, not even Google's cookieless pings. With `site.consent.mode: "advanced"` (Site → Cookie banner → Count visits without cookies) `Base.astro` writes the head snippet straight into `<head>`, right after the defaults, so the Google tag loads on every visit and sends cookieless pings while `analytics_storage` is denied. The body snippet still waits in its `<template>`. Only Consent Mode tags belong in the head snippet in this mode: anything else there runs before consent.

The defaults script (`consentDefaultScript()` in `src/lib/consent.ts`) also reads the stored choice, from the shared cookie or `localStorage`, and sends `analytics_storage: 'granted'` straight after the defaults when the visitor accepted earlier. A tag that loads with the page then counts it with cookies from the first hit, instead of waiting for the banner script.

In dev and previews the banner and its choices work, and nothing is loaded or sent, so your own testing stays out of the numbers. `<noscript>` fallbacks in `bodyEnd`, such as the Google Tag Manager iframe, cannot wait for consent and never run while the banner is on.

A theme with its own layout needs three things: render the `template` elements and a banner element carrying `data-consent-banner` (hidden by default) with `data-consent-accept` and `data-consent-reject` buttons, put `data-consent-open` on any element that should reopen it, and import `initConsent` from the script. The default words come from `consentCopy(site.consent)`, which `bearminion` exports.

## Contact form

The Contact section (`npx bearminion add form` adds it, with its handler and the glue for your host) always posts to `/api/contact` and never shows "sent" for a message that went nowhere. Nothing about the form is stored in the content files: the handler is code in `src/forms/contact.ts`, and the public Turnstile site key is `PUBLIC_TURNSTILE_SITE_KEY` in the environment. `src/lib/contact-form.ts` holds the rules (what is sent, how an answer is read, the `_gotcha` trap and the 1.5 s minimum time) and `src/components/sections/contact/form.ts` wires them to the page: sending, sent, a failure shown in a message at the bottom of the screen that stays until the visitor closes it, field errors under their fields, the Cloudflare Turnstile widget when `PUBLIC_TURNSTILE_SITE_KEY` is set at build time, and a success `message` from the handler in place of the thank-you text. The page sends JSON. While `src/forms/contact.ts` does not exist, `astro dev` and `astro build` print a warning (`src/lib/form-check.ts`, wired in `astro.config.ts`) and the section's settings in the editor say so; it never fails the build.

The handler holds the keys that must stay private. Put `defineForm(...)` from `bearminion/forms` in `src/forms/contact.ts`; `astro dev` answers it at `/api/contact` (a dry run until `BEARMINION_FORMS_LIVE=on` is in `.env.local`), and a few lines of glue for Vercel, Netlify, Cloudflare or an Astro endpoint serve it once published. The template ships no `src/forms` folder and no server code, so the build stays static and warns until you add one. `.env.example` lists the environment variables the form uses (the Turnstile keys, `BEARMINION_FORMS_LIVE`); copy it to `.env`. `BEARMINION_VIDEOS_DIR` and `BEARMINION_FORMS_DIR` move the editor's video uploads and the dev forms folder for tests, like the content and uploads variables. See the [Forms guide](https://docs.bearminion.com/forms).

## Dev editor

`astro.config.ts` registers `bearminion()`. It is active only while `pnpm dev` is running. The production build does not add editor routes, scripts, or the overlay.

The page gets a shadow-root overlay. Click text with `data-field` to edit it, and hover a section (`data-section-id`) for add, duplicate, move, and delete. The editor frames the page with a navigation on the left, a top bar and an inspector on the right; Ctrl+E / Cmd+E shows or hides the inspector. Ctrl+S / Cmd+S saves. Escape leaves a field, then closes the add picker, then goes back from a full-screen view. Unsaved edits show as Unsaved in the top bar and trigger a beforeunload warning.

A variant change, a new, duplicated, moved, or deleted section, and an inspector value with no text of its own on the page (such as a video link) are re-rendered by `POST /__bearminion/api/preview`. The handler validates the draft, renders `SectionList` with Astro's container API inside the Vite SSR runner, and returns HTML. The overlay replaces `main#content` and runs scripts the page had not loaded, so a section type added from the picker works at once. A section script binds on load and again on the `bearminion:preview` event, and marks what it bound so it never binds twice. Nothing is written until save. In dev, an image path under `src/assets/` that is missing from the eager glob is served from `/__bearminion/assets` so a new upload can use a plain `<img>` immediately. When the file is gone, that route returns a Missing image placeholder instead, so the page shows the gap. Production still resolves that path with `import.meta.glob` and Astro `<Image>`, and still throws if the file is missing; the editor's save validation keeps content from pointing at a missing file.

Header links nest up to three levels (`MAX_NAV_DEPTH`). Desktop navigation uses hover and focus flyouts. The mobile menu uses an accordion. The link picker lists pages, `#anchor` on the current page, `/page#anchor` on other pages, and a custom URL.

The API is `/__bearminion/api` on localhost. Saving `content/*.json` asks the editor to reload. If the draft is still dirty, the editor asks to save, discard, or cancel first. Unsaved drafts are kept in `localStorage` until save or discard. An upload does not reload by itself, so the draft can preview the new file before save. Request and response shapes, with curl examples, are in the [Dev API docs](https://docs.bearminion.com/dev-api/), and every screen is described in [the editor docs](https://docs.bearminion.com/editor/).

```bash
pnpm dev
curl -s http://127.0.0.1:4321/__bearminion/api/pages
```

## Outside the BearMinion repository

Nothing in this folder points outside it. `package.json` asks for `bearminion` by version range, not `workspace:*`, so a copy installs with a plain `npm install`, `pnpm install` or `yarn`. In the BearMinion monorepo pnpm links that range to `packages/editor`.

To try unreleased changes from the monorepo, build a tarball with `pnpm --filter bearminion pack` and point the copy at it: `"bearminion": "file:/path/to/bearminion-1.0.0.tgz"`. CI does the same with the packed `create-bearminion` on every pull request.

The editor's end-to-end tests and this template's unit tests live in the monorepo's `tests/` package, not here.

<!-- storybook:start -->
## Storybook

Storybook 11 with `@storybook-astro/framework`, which renders the `.astro` files on the server, so the components stay Astro. Tailwind and the design tokens come from `src/styles/global.css`, imported in `.storybook/preview.css`. The Tailwind Vite plugin is the one already set in `astro.config.ts`.

```bash
npm run storybook
npm run build-storybook
```

`storybook` serves it at `http://localhost:6006`, where Controls re-render Astro stories. `build-storybook` writes a static site to `storybook-static/`. That build pre-renders each story with its saved args, so its Controls panel is off.

The framework needs Node.js 22.19 or newer, or 24 and up. It does not support 23, which the site itself runs on. The first run writes `.storybook/storybook.lock`: commit it.

Stories live next to the component as `Component.stories.ts`. The `title` sets the sidebar group: `Atoms/Button`, `Molecules/SectionShell`, `Organisms/Header`, `Sections/Hero`. Props are `args`. Children go in `args.slots.default` (a string, another `.astro` component, or `{ component, props, slots }`). Named slots use the same shape. Section stories pass the matching block from `content/pages/index.json`, or the section’s own defaults when the home page has none.

```ts
import Button from './Button.astro'

export default {
  title: 'Atoms/Button',
  component: Button,
}

export const Playground = {
  args: {
    variant: 'primary',
    size: 'md',
    href: '/about',
    slots: { default: 'Read the approach' },
  },
}
```

A section takes one object, so its Controls are named by a path in it, such as `section.variant`. `sectionArgTypes()` in `src/stories/options.ts` lists them, and `renderWithPaths` from the same file puts each value in its place. The story of a section you add needs both.

A component’s own `<script>` runs in a story; the page layout’s scripts do not, so a section with motion on shows at once. The editor opens on pages only. Images show as uploaded, without Astro’s optimizer, which runs in `astro build`. `build-storybook` can log `Failed to create the dev server app: transport was disconnected`. The renderer closes a helper server before Astro has finished starting it, and the stories come out complete.
<!-- storybook:end -->
