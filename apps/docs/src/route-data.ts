import { defineRouteMiddleware } from '@astrojs/starlight/route-data'
import scene from './assets/hero-scene.svg?raw'

/**
 * The docs home is `docs/README.md`, which is also the docs folder's index on GitHub. Its landing layout (no sidebar, no
 * table of contents, a hero) is set here rather than in its front matter, where GitHub would print it as a table.
 */
export const onRequest = defineRouteMiddleware(({ locals }) => {
  const route = locals.starlightRoute
  // Starlight gives the root index an empty id.
  if (route.id !== '') return

  route.entry.data.template = 'splash'
  route.hasSidebar = false
  route.toc = undefined
  route.pagination = { prev: undefined, next: undefined }
  route.entry.data.hero = {
    tagline: 'Click to edit. Commit to publish.',
    // Inline, not an <img>, so its sky can take the theme's colours.
    image: { html: scene.replace(/<!--[\s\S]*?-->\s*/, ''), alt: '' },
    actions: [
      { text: 'Get started', link: '/getting-started/', variant: 'primary', icon: { type: 'icon', name: 'right-arrow' } },
      { text: 'Browse sections', link: '/sections/', variant: 'minimal' },
    ],
  }
})
