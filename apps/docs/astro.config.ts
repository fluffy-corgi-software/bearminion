import { fileURLToPath } from 'node:url'
import { unified } from '@astrojs/markdown-remark'
import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import { checkLinks } from './src/check-links'
import { remarkRepoLinks } from './src/remark-repo-links'
import { remarkSectionPreviews } from './src/remark-section-previews'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const github = 'https://github.com/fluffy-corgi-software/bearminion'
const linkProblems: string[] = []

export default defineConfig({
  site: 'https://docs.bearminion.com',
  vite: {
    // Fonts stay files of their own, as in the template: the small ones would be written into the stylesheet otherwise.
    build: { assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined) },
  },
  markdown: {
    // The pages are the repository's docs/ folder; their GitHub-style links become site and GitHub URLs.
    processor: unified({
      remarkPlugins: [
        [remarkRepoLinks, { repoRoot, docsDir: `${repoRoot}docs`, github, problems: linkProblems }],
        // Each layout's screenshot on a section page becomes the layout itself, live (scripts/build-previews.mjs).
        [
          remarkSectionPreviews,
          {
            sectionsDir: `${repoRoot}docs/sections`,
            previewsDir: fileURLToPath(new URL('./public/previews', import.meta.url)),
            problems: linkProblems,
          },
        ],
      ],
    }),
  },
  integrations: [
    starlight({
      title: 'BearMinion',
      description: 'Documentation for BearMinion, a git-based CMS for Astro: the editor, the content files, themes and the API.',
      favicon: '/favicon.png',
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://docs.bearminion.com/og.png' } },
        { tag: 'script', attrs: { type: 'module', src: '/section-preview.js' } },
        {
          tag: 'meta',
          attrs: { property: 'og:image:alt', content: 'BearMinion: a git-based CMS for Astro. Click to edit. Commit to publish.' },
        },
      ],
      social: [
        { icon: 'github', label: 'GitHub', href: github },
        { icon: 'npm', label: 'npm', href: 'https://www.npmjs.com/package/create-bearminion' },
      ],
      // Page paths are relative to this folder (`../../docs/editor.md`), so the base is this folder in the repository.
      editLink: { baseUrl: `${github}/edit/main/apps/docs/` },
      lastUpdated: true,
      // The docs home's landing layout (src/route-data.ts).
      routeMiddleware: './src/route-data.ts',
      customCss: [
        // With the .css on: a bare package name looks like JavaScript to Vite, which then leaves it to Node in dev and fails.
        '@fontsource-variable/bricolage-grotesque/index.css',
        '@fontsource/jetbrains-mono/400.css',
        './src/styles/brand.css',
      ],
      components: {
        // bearminion.com's analytics and cookie banner (src/consent.ts).
        Head: './src/components/Head.astro',
        Footer: './src/components/Footer.astro',
        SiteTitle: './src/components/SiteTitle.astro',
        SocialIcons: './src/components/SocialIcons.astro',
      },
      sidebar: [
        { label: 'Start here', items: ['getting-started', 'updating'] },
        {
          label: 'Using BearMinion',
          items: ['editor', 'hosted-editor', 'content', 'content-types', 'taxonomies', 'locales', 'redirects', 'cli'],
        },
        {
          label: 'Forms',
          items: [
            'forms',
            'forms/vercel',
            'forms/netlify',
            'forms/cloudflare',
            'forms/handler',
            'forms/email',
            'forms/spam',
            'forms/troubleshooting',
          ],
        },
        {
          label: 'Sections',
          items: [
            'sections',
            'sections/hero',
            'sections/logo-strip',
            'sections/steps',
            'sections/gallery',
            'sections/features',
            'sections/text',
            'sections/text-image',
            'sections/stats',
            'sections/testimonials',
            'sections/pricing',
            'sections/media',
            'sections/code-tabs',
            'sections/compare',
            'sections/changelog',
            'sections/faq',
            'sections/cta',
            'sections/contact',
          ],
        },
        { label: 'Building with BearMinion', items: ['custom-section', 'themes', 'integration', 'dev-api'] },
      ],
    }),
    // After the build: every internal link and #anchor must exist. starlight-links-validator cannot be used here: it
    // derives page URLs from paths under src/content/docs, and these pages come from the repository's docs/ folder.
    checkLinks({ problems: linkProblems }),
  ],
})
