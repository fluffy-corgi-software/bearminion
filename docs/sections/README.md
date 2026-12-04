---
title: Sections
description: "Every section BearMinion has, which ones a new site starts with, the controls they share and a page for each one: layouts, options, content and screenshots."
sidebar:
  order: 0
  label: Overview
---

There are 17 section types and 50 layouts. A new site starts with nine of them, marked below with a box icon (**Starter** on GitHub); the rest are one command away (`npx bearminion add pricing`), and the Contact section comes with its form handler from `npx bearminion add form`. Each one has its own page: what it is for, the layouts you can switch between, and the options and content it takes. On docs.bearminion.com every layout is shown live, with its default content: switch its tone and the screen width, and open the **Content** tab for the section as it sits in a page file. On GitHub the pages show a screenshot of each layout instead.

Every section shares six controls, in the editor's **Section** tab and in the page JSON:

- **Layout** (`variant`): one of the layouts listed under the section.
- **Tone** (`tone`): `base`, `subtle`, `inverse` or `brand`. Every layout works in all four.
- **Motion** (`motion`): whether the section animates in. The site-wide default applies until you set it.
- **Top spacing** and **Bottom spacing** (`spaceTop`, `spaceBottom`): how much of the section's own padding it keeps, `none` (0), `half` (½) or `full` (1). Unset is `full`, the theme's design, and the editor writes nothing for it. `none` on two neighbouring sections of the same tone joins them into one band.
- **Anchor** (`anchor`): an optional lowercase slug that becomes the section's `id`, so a link can jump to it.

Optional text, links and images can be left out. The editor shows an empty field or an **Add** slot, and a built page leaves out whatever is empty. A section with a list shows its recommended length next to the list, and refuses to go outside the minimum and maximum. Sections are defined in `templates/default/src/components/sections/<name>/`. See [Building a theme](../themes.md#section-registry) to change one or add your own, and [Content files](../content.md) for the JSON.

| Section | Use it for | Layouts |
| --- | --- | --- |
| [Hero](hero.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | The opening of a page | `split`, `centered`, `editorial` |
| [Logo strip](logo-strip.md) | Customer or partner logos | `row`, `grid`, `marquee` |
| [Steps](steps.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | A few short points with an icon each | `columns`, `rail`, `list`, `keys`, `panel` |
| [Gallery](gallery.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | Many pictures, with a lightbox | `grid`, `masonry`, `featured` |
| [Features](features.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | Cards of benefits | `cards`, `list`, `bento`, `screens` |
| [Text](text.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | Plain long-form text | `left`, `center` |
| [Text + Image](text-image.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | Text beside a picture | `right`, `left`, `wide` |
| [Stats](stats.md) | Big numbers with short labels | `row`, `cards`, `split` |
| [Testimonials](testimonials.md) | Quotes with a name | `grid`, `featured`, `carousel` |
| [Pricing](pricing.md) | Plans side by side | `tiers`, `table`, `single` |
| [Media](media.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | One video or image | `centered`, `wide`, `split` |
| [Code tabs](code-tabs.md) | Code samples in tabs, with numbered points | `side`, `top` |
| [Compare](compare.md) | Options side by side, yours highlighted | `centered`, `left` |
| [Changelog](changelog.md) | The latest releases and what changed | `cards`, `timeline` |
| [FAQ](faq.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | Questions that open to show answers | `accordion`, `split`, `grid` |
| [Call to action](cta.md) <span class="bm-starter" tabindex="0" data-tooltip="Comes with every new site"><span class="sr-only">Starter</span></span> | A closing heading and button | `band`, `centered`, `terminal` |
| [Contact](contact.md) | Contact details beside a form | `split`, `card`, `minimal` |

Any section a site does not have yet, it gets with `npx bearminion add <name>`; see [The command line](../cli.md).
