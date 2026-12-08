import type { RegistryGroup } from './types.js'

/**
 * What the hosted editor needs in a site's own files, that `npm update bearminion` does not bring. Some belong to a
 * section (media, logo-strip) and are written only when the site has that section.
 */
export const HOSTED_GROUP: RegistryGroup = {
  label: 'Hosted editor',
  description:
    "The starter's files that the hosted editor depends on: the editing flag, the image components, SEO, the types and the page routes.",
  files: [
    'src/components/atoms/Image.astro',
    'src/components/molecules/MediaFrame.astro',
    'src/components/sections/logo-strip/LogoStrip.astro',
    'src/components/sections/media/Media.astro',
    'src/components/sections/media/MediaPlayer.astro',
    'src/components/seo/Seo.astro',
    'src/env.d.ts',
    // The theme's texts: src/lib/i18n.ts reads them with import.meta.glob, which the import closure does not follow.
    'src/i18n/en.json',
    'src/lib/editing.ts',
    'src/lib/image-url.ts',
    'src/pages/404.astro',
    'src/pages/[...slug].astro',
  ],
}

/**
 * What a site made before content types needs in its own files to publish declared types: the route that draws every
 * kind of address, the collections, the content readers and the listing's two components. `astro.config.ts` is the
 * site's own and is never written; the docs show the two lines to change there.
 */
export const TYPES_GROUP: RegistryGroup = {
  label: 'Content types',
  description: "The starter's files that publish the entries, singles and listing pages of declared content types.",
  files: [
    'src/components/organisms/EntryList.astro',
    'src/components/organisms/Pagination.astro',
    'src/content.config.ts',
    // The listing's labels come from the theme's texts since 1.27.
    'src/i18n/en.json',
    'src/lib/content.ts',
    'src/lib/i18n.ts',
    'src/lib/sitemap.ts',
    'src/pages/[...slug].astro',
  ],
}

/**
 * What a site made before locales needs in its own files to publish more than one language: the routes and content
 * readers that know `content/<locale>/`, the theme's texts, `hreflang`, and the language switcher in the header.
 * `astro.config.ts` is the site's own; the docs show the line that adds the sitemap's alternates.
 */
export const LOCALES_GROUP: RegistryGroup = {
  label: 'Locales',
  description: "The starter's files that publish more than one language: routes, the theme's texts, hreflang and the language switcher.",
  files: [
    'src/components/organisms/EntryList.astro',
    'src/components/organisms/Footer.astro',
    'src/components/organisms/Header.astro',
    'src/components/organisms/LanguageSwitcher.astro',
    'src/components/organisms/MobileBranch.astro',
    'src/components/organisms/MobileMenu.astro',
    'src/components/organisms/Pagination.astro',
    'src/components/seo/Seo.astro',
    'src/content.config.ts',
    'src/i18n/en.json',
    'src/layouts/Base.astro',
    'src/lib/content.ts',
    'src/lib/i18n.ts',
    'src/lib/render-preview.ts',
    'src/lib/sitemap.ts',
    'src/pages/[...slug].astro',
  ],
}

/**
 * What a site made before taxonomies needs in its own files to draw their archive pages: the route that draws an
 * archive, the content reader that reads the terms, and the list with a line for the term's description. Taxonomies
 * without archives need none of it.
 */
export const TAXONOMIES_GROUP: RegistryGroup = {
  label: 'Taxonomies',
  description: "The starter's files that draw the archive pages of categories, tags and other taxonomies.",
  files: [
    'src/components/organisms/EntryHeader.astro',
    'src/components/organisms/EntryList.astro',
    'src/components/organisms/EntryNav.astro',
    // The theme's texts: src/lib/i18n.ts reads them with import.meta.glob, which the import closure does not follow.
    'src/i18n/en.json',
    'src/lib/content.ts',
    'src/pages/[...slug].astro',
  ],
}

export const GROUPS: Record<string, RegistryGroup> = {
  hosted: HOSTED_GROUP,
  types: TYPES_GROUP,
  locales: LOCALES_GROUP,
  taxonomies: TAXONOMIES_GROUP,
}
