/**
 * `bearminion`: the content model. Schemas, `define*` helpers, marks and the theme palette. Nothing here imports
 * Node or Astro internals, so theme components, client scripts and the editor overlay can all use it.
 * The Astro integration, the content store and the build-time loaders are in `bearminion/astro`.
 */
export { defineSection } from './define-section.js'
export type { SectionConfig, SectionDefinition } from './define-section.js'
export { defineWireframe, wireKinds, wireframeIssues } from './wireframe.js'
export type { WireKind, WireRect, Wireframe } from './wireframe.js'
export type { OptionalContent } from './section-optional.js'
export type { FieldChoices, FieldIcons, ShowCondition, ShowWhen } from './field-rules.js'

export { ContentError, ContentReadError, ContentValidationError } from './errors.js'
export type { ContentIssue } from './errors.js'

export {
  MAX_NAV_DEPTH,
  htmlIdSchema,
  imageSchema,
  linkSchema,
  richTextSchema,
  textMarkSchema,
  textSchema,
  toneSchema,
  trackingIdSchema,
  withEmphasis,
} from './fields.js'
export {
  DEFAULT_IMAGE_FIT,
  DEFAULT_IMAGE_POSITION,
  IMAGE_FITS,
  IMAGE_POSITIONS,
  isImageFit,
  isImagePosition,
} from './image-layout.js'
export type { ImageFit, ImagePosition } from './image-layout.js'
export type {
  ButtonStyle,
  Image,
  Link,
  RichText,
  Text,
  TextMark,
  Tone,
} from './fields.js'

export {
  applyTextMark,
  fontMarks,
  markClass,
  marksFromEmphasis,
  reconcileMarks,
  renderMarkedHtml,
  splitMarkedText,
  weightMarks,
} from './marks.js'
export type { FontMark, TextRun, WeightMark } from './marks.js'

export { defaultTheme, defineTheme } from './theme.js'
export type { ThemeConfig, ThemeDefinition, ThemeFont } from './theme.js'

export { defineThemePreview } from './preview.js'
export type { SitePreviewHtml, ThemePreview } from './preview.js'

export { collection } from './collections.js'
export type { CollectionOptions } from './collections.js'
export { LISTINGS_COLLECTION, SINGLES_COLLECTION, defineTypes, multi, resolveTypes, single } from './content-types.js'
export type {
  ContentType,
  ContentTypes,
  Entry,
  MultiType,
  ResolvedTypes,
  SingleType,
  ListingDocument,
  ListingOptions,
  SingleOptions,
  SortRule,
  TypeOptions,
} from './content-types.js'
export {
  LOCALE_CODE,
  LOCALE_SITES_COLLECTION,
  SITE_LOCALE_KEYS,
  createTranslator,
  defineLocales,
  localeCollection,
  localizeSite,
  localeDir,
  localePath,
  localizedKey,
  mergeSiteOverlay,
  resolveLocales,
  siteKey,
  siteOverlayIssues,
} from './locales.js'
export type { Dictionary, LocalesOptions, ResolvedLocales, TranslatorOptions } from './locales.js'
export {
  ARCHIVE_ENTRY,
  ARCHIVE_FILE,
  archiveKey,
  TAXONOMIES_DIR,
  TaxonomiesError,
  createTermSchema,
  defineTaxonomies,
  entryTermsSchema,
  resolveTaxonomies,
  taxonomy,
  termAncestors,
  termPath,
  MAX_TERM_DEPTH,
  termKey,
  termWarnings,
  termWarningsMessage,
  termsCollection,
} from './taxonomies.js'
export type {
  EntryTerms,
  ResolvedBinding,
  ResolvedTaxonomies,
  Taxonomies,
  Taxonomy,
  TaxonomyBinding,
  TaxonomyOptions,
  Term,
  TermWarning,
} from './taxonomies.js'
export {
  archiveEntries,
  entryContext,
  entryContextOf,
  archivePath,
  archiveRoute,
  findRoute,
  hreflangLinks,
  isDraft,
  matchPath,
  routeAlternates,
  siteRoutes,
} from './routing.js'
export type {
  Alternate,
  ArchiveOptions,
  EntryContext,
  EntryContextInput,
  EntryTerm,
  ArchiveRoute,
  ListedEntry,
  ListingRoute,
  PageRoute,
  Pagination,
  PathMatch,
  Route,
  RouteOptions,
  RoutesModel,
  SiteContent,
} from './routing.js'
export { publicPath } from './public-path.js'
export { siteRedirects } from './redirects.js'
export type { Redirect, RedirectStatus, SiteRedirect } from './redirects.js'
export { fillPattern } from './seo-patterns.js'
export { API_PREFIX } from './model.js'
export type { ContentModel, SectionRegistry } from './model.js'

export { withoutOrphanSections } from './page.js'
export { HONEYPOT_FIELD, TURNSTILE_FIELD } from './form-contract.js'
export type { FormFieldErrors, FormResult, FormSubmission } from './form-contract.js'
export { VIDEO_FILE, parseMediaSource } from './media-source.js'
export type { MediaSource } from './media-source.js'
export { SCHEMA_VERSION_KEY, createMigrator } from './migrate.js'
export type { ContentMigration, ContentMigrator, ContentVersioning, DocumentKind } from './migrate.js'

export type * from './api-types.js'

export { SYSTEM_PAGES, createPageSchema, isSystemPage, jsonLdSchema, pageStatusSchema, seoSchema } from './page.js'
export {
  formatJsonLd,
  generateSiteJsonLd,
  hasJsonLdId,
  isPlaceholderSiteUrl,
  jsonLdWarnings,
  mergeJsonLd,
  parseJsonLdInput,
  siteJsonLdIds,
  upsertJsonLd,
} from './json-ld.js'
export type { JsonLdBlock, JsonLdResult, SiteJsonLdIds, SiteJsonLdSource } from './json-ld.js'
export type { Page, PageStatus, Seo } from './page.js'

export {
  buttonStyles,
  motionOption,
  sectionSpaces,
  themeModes,
  toneOption,
  tones,
  variantOption,
} from './section-options.js'
export type {
  BooleanOption,
  CountRule,
  EnumOption,
  NumberOption,
  Option,
  SectionSpace,
  StringOption,
} from './section-options.js'

export { anchorSchema, createSectionSchema, sectionIdSchema, sectionSpaceSchema } from './section-schema.js'
export type { BaseSection, PropsOf, SectionOf } from './section-schema.js'

export {
  CONSENT_ADVANCED_BODY,
  CONSENT_COPY,
  CONSENT_HREF,
  CONSENT_LIMITS,
  CONSENT_MODES,
  CONSENT_REOPEN,
  consentCopy,
  consentDefaults,
  consentTextIssues,
} from './consent.js'
export type { ConsentCopy, ConsentMode, ConsentReopen, ConsentText, ConsentTextKey } from './consent.js'

export {
  BRAND_LOGO_HEIGHT,
  DEFAULT_MAX_FOOTER_COLUMNS,
  DEFAULT_MAX_HEADER_ACTIONS,
  brandLogoSchema,
  defineSite,
  siteAnalyticsSchema,
  siteConsentSchema,
  siteSeoSchema,
  themeColorsSchema,
  themeSchema,
} from './site.js'
export {
  HEX_COLOR,
  contrastChecks,
  contrastRatio,
  derivePalette,
  hasOverrides,
  hasThemeColors,
  hexToToken,
  themeCss,
  tokenToHex,
  type ContrastCheck,
  type ThemeColors,
} from './theme-colors.js'
export type {
  Footer,
  FooterColumn,
  FooterConfig,
  Header,
  HeaderConfig,
  Site,
  SiteConfig,
  SiteDefinition,
  SiteOf,
  SiteAnalytics,
  SiteConsent,
  SiteSeo,
  SiteWith,
  Theme,
} from './site.js'
