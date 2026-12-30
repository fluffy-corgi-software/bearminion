import type { Alternate } from './routing.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AstroIntegration } from 'astro'
import { editorClientPlugin } from './editor-client.js'
import { createFormsMiddleware, formsAreLive, resolveFormsConfig } from './forms-dev.js'
import { createEditorMiddleware } from './middleware.js'
import { DEFAULT_CONTENT_DIR } from './model.js'
import { API_PREFIX, resolveEditorContext, type BearminionOptions } from './options.js'
import { PreviewUnavailableError, loadThemePreview, type SitePreviewHtml } from './preview.js'
import { setSlashPolicy, slashPolicy } from './public-path.js'
import {
  createRedirectsMiddleware,
  planRedirects,
  redirectDelivery,
  redirectsHost,
  writeRedirectsFile,
  type RedirectsHost,
} from './redirects-build.js'
import type { SiteRedirect } from './redirects.js'
import { contentReloadPlugin, dropEarlyReloadAfterSave } from './reload.js'
import { missingRoutes, missingRoutesMessage, staleRouteFile, taxonomyWarnings } from './route-check.js'
import { resolveDir } from './security.js'
import { staleSectionsMessage, syncSections } from './sections-manifest.js'

export interface BearminionIntegration extends AstroIntegration {
  name: 'bearminion'
}

/**
 * Dev-only Astro integration. `astro build`, `astro preview`, and `astro sync`
 * return before any plugin, route, or script is registered. `astro:server:setup`
 * runs only while `astro dev` is serving. A build adds one thing to the site: the redirects of `redirects.json`, when
 * there are any. Once the pages are written it checks that every declared content type got its pages.
 */
export function bearminion(options: BearminionOptions): BearminionIntegration {
  /** Set once the config is final: the project root, and whether every page is written at build time. */
  let project: { root: string; static: boolean; build: { redirects?: boolean } } | undefined
  /** The redirects for the host's `_redirects`, written once the pages are. */
  let hostFile: { host: RedirectsHost; rules: SiteRedirect[] } | undefined
  return {
    name: 'bearminion',
    hooks: {
      'astro:config:setup'({ command, config, updateConfig, injectScript, logger }) {
        if (options.sectionsDir !== undefined) {
          const { changed } = syncSections(path.resolve(rootPath(config.root), options.sectionsDir), { check: true })
          if (changed.length > 0) {
            // A build with stale files would render the wrong sections, so it stops. The dev server only says so.
            if (command !== 'dev') throw new Error(staleSectionsMessage(changed))
            logger.warn(staleSectionsMessage(changed))
          }
        }
        const stale = staleRouteFile(options, rootPath(config.root))
        // A route file from before taxonomies still draws every route, archives as empty pages: a build would publish
        // them blank, so it stops. The dev server only says so.
        if (command !== 'dev') {
          if (stale?.lacks === 'archives') throw new Error(stale.message)
          if (command === 'build') {
            const contentDir = resolveDir(rootPath(config.root), options.contentDir, DEFAULT_CONTENT_DIR)
            const host = redirectsHost(config, options.redirects)
            const { redirects, hosted, skipped } = planRedirects(options, contentDir, config, host)
            if (host) hostFile = { host, rules: hosted }
            for (const line of skipped) logger.warn(`Redirect left out, ${line}`)
            if (Object.keys(redirects).length > 0) updateConfig({ redirects })
          }
          return
        }
        if (stale) logger.warn(stale.message)
        // Storybook loads the site's config the way the dev server does, and runs the scripts integrations add to a page.
        // A story is no page of the site: there is nothing to edit, and the editor would lie over it.
        if (process.env.STORYBOOK === 'true') return
        const context = resolveEditorContext(options, rootInput(config.root))
        updateConfig({
          vite: {
            server: {
              watch: {
                // New uploads match the image glob. Ignoring the folder keeps
                // `astro dev` from full-reloading and dropping the draft.
                ignored: [
                  `${context.uploadsDir.replaceAll('\\', '/')}/**`,
                  `${context.videosDir.replaceAll('\\', '/')}/**`,
                  `${context.root.replaceAll('\\', '/')}/.editor/**`,
                ],
              },
            },
            plugins: [contentReloadPlugin([context.contentDir]), editorClientPlugin()],
          },
        })
        injectScript('page', 'import "virtual:bearminion-editor"')
      },
      'astro:config:done'({ config }) {
        project = { root: rootPath(config.root), static: config.output === 'static', build: { redirects: config.build?.redirects } }
        // The addresses routes hand to links (lists, page numbers, hreflang) take the form the build writes pages in.
        setSlashPolicy(slashPolicy(config))
      },
      'astro:build:done'({ dir, pages, logger }) {
        if (hostFile) writeRedirectsFile(dir, hostFile.rules, hostFile.host)
        // A server build draws pages on request, so there is no list of written pages to hold the types against.
        if (!project?.static) return
        const contentDir = resolveDir(project.root, options.contentDir, DEFAULT_CONTENT_DIR)
        const terms = taxonomyWarnings(options, contentDir)
        if (terms) logger.warn(terms)
        const missing = missingRoutes(
          options,
          contentDir,
          pages.map((page) => page.pathname),
        )
        if (missing.length > 0) throw new Error(missingRoutesMessage(missing, options))
      },
      'astro:server:setup'({ server, logger }) {
        const context = resolveEditorContext(options, server.config.root)
        context.redirectDelivery = () => redirectDelivery(context.root, { build: project?.build })
        const previewModule = options.previewModule ?? '/src/lib/render-preview.ts'
        const reloads = dropEarlyReloadAfterSave(server, context.contentDir)
        server.middlewares.use(announceVideoChanges(server, context.videosDir))
        server.middlewares.use(createRedirectsMiddleware(options, context.contentDir))
        const forms = resolveFormsConfig(options.forms, context.root)
        if (forms) {
          server.middlewares.use(
            createFormsMiddleware({
              ...forms,
              root: context.root,
              live: formsAreLive(context.root),
              load: (file) => loadModule(server.environments.ssr, file),
              log: { info: (message) => logger.info(message), error: (message) => logger.error(message) },
            }),
          )
        }
        // Every write through the editor API, not only Save: a list action (duplicate, publish, delete) writes content
        // too, and Vite's bare reload for it would reload the page past the editor's guard and drop the unsaved draft.
        server.middlewares.use((req, _res, next) => {
          if (req.method !== 'GET' && req.method !== 'HEAD' && (req.url ?? '').startsWith(`${API_PREFIX}/`)) reloads.saving()
          next()
        })
        server.middlewares.use(
          createEditorMiddleware(context, {
            renderPreview: (page, motion) => renderPreview(server.environments.ssr, previewModule, page, motion),
            renderSitePreview: (site, pathname, alternates) =>
              renderSitePreview(server.environments.ssr, previewModule, site, pathname, alternates),
          }),
        )
      },
    },
  }
}

/**
 * The videos folder is ignored by the file watcher (see above), but Vite learns which files `public/` holds from that
 * watcher, and answers 404 for any other path. So a video uploaded in the editor would not play in the dev site until
 * the server restarted. After an upload or delete, tell Vite about exactly the files that appeared or went away.
 * The event only refreshes Vite's list of public files; it does not reload the page, so the draft stays.
 */
export function announceVideoChanges(server: { watcher: { emit: (event: 'add' | 'unlink', file: string) => unknown } }, videosDir: string) {
  const list = (): Set<string> => {
    try {
      return new Set(fs.readdirSync(videosDir))
    } catch {
      return new Set()
    }
  }
  return (
    req: { method?: string; url?: string },
    res: { once: (event: 'finish', listener: () => void) => unknown },
    next: () => void,
  ): void => {
    const route = (req.url ?? '').split('?')[0]?.replace(/\/$/, '') ?? ''
    if (
      (req.method === 'POST' || req.method === 'DELETE') &&
      (route === `${API_PREFIX}/videos` || route.startsWith(`${API_PREFIX}/videos/`))
    ) {
      const before = list()
      res.once('finish', () => {
        const after = list()
        for (const name of after) if (!before.has(name)) server.watcher.emit('add', path.join(videosDir, name))
        for (const name of before) if (!after.has(name)) server.watcher.emit('unlink', path.join(videosDir, name))
      })
    }
    next()
  }
}

/** Loads a module through the dev server's SSR runner, so TypeScript works and an edit is picked up on the next call. */
async function loadModule(environment: object, file: string): Promise<unknown> {
  const runner = (environment as { runner?: { import?: (id: string) => Promise<unknown> } }).runner
  if (!runner?.import) throw new Error('The SSR dev environment cannot load a form.')
  return runner.import(file)
}

async function renderPreview(environment: object, previewModule: string, page: unknown, motion: boolean): Promise<string> {
  const preview = await loadThemePreview(environment, previewModule)
  const sections = typeof page === 'object' && page !== null && 'sections' in page && Array.isArray(page.sections) ? page.sections : []
  return preview.page({ sections, motion })
}

async function renderSitePreview(
  environment: object,
  previewModule: string,
  site: unknown,
  pathname: string,
  alternates: Alternate[] = [],
): Promise<SitePreviewHtml> {
  const preview = await loadThemePreview(environment, previewModule)
  if (!preview.site) {
    throw new PreviewUnavailableError(`${previewModule} does not define \`site\`, so header and footer have no live preview.`)
  }
  return preview.site({ site: site as never, pathname, alternates })
}

function rootPath(root: unknown): string {
  const input = rootInput(root)
  return input instanceof URL ? fileURLToPath(input) : input
}

function rootInput(root: unknown): string | URL {
  if (typeof root === 'string' || root instanceof URL) return root
  return process.cwd()
}
