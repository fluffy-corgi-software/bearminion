import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { starter } from './dev-server'

/*
 * A throwaway copy of the starter with its own content model, for tests of what a model declares (content types,
 * locales). `node_modules` is linked to the starter's, so the copy runs the workspace's bearminion.
 */

export interface StarterCopy {
  root: string
  /** Read a JSON file of the copy, relative to its root. */
  readJson: (file: string) => Record<string, unknown>
  writeJson: (file: string, value: unknown) => void
  remove: () => void
}

export function copyStarter(options: { label: string; imports?: string; model?: string }): StarterCopy {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `bearminion-${options.label}-`))
  fs.cpSync(starter, root, { recursive: true, filter: (source) => !/[/\\](node_modules|dist|\.astro|\.editor)$/.test(source) })
  fs.symlinkSync(path.join(starter, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  const file = path.join(root, 'src/lib/content-model.ts')
  let source = fs.readFileSync(file, 'utf8')
  if (options.imports) source = `${options.imports}\n${source}`
  if (options.model) source = source.replace('  schemaVersion: 3,', `${options.model}\n  schemaVersion: 3,`)
  fs.writeFileSync(file, source)
  return {
    root,
    readJson: (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) as Record<string, unknown>,
    // Written aside and moved into place, as the editor writes. A dev server that reads a file while it is still empty
    // drops the page, and may not look again.
    writeJson: (name, value) => {
      const file = path.join(root, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`)
      fs.renameSync(`${file}.tmp`, file)
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  }
}

/** A production build of a copy: vitest's own variables (NODE_ENV=test, DEV, MODE…) would make Astro build as dev. */
/**
 * A page as an older release's footer drew it. The footer now draws the badge in every layout, not in Columns only,
 * so an upgrade test that takes the new Footer.astro compares pages with that one change undone.
 */
export function withoutFooterBadge(html: string): string {
  return html
    .replace(/<span class="[^"]*" data-field="footer\.badge"><span[^>]*><\/span>[^<]*<\/span>/g, '')
    .replaceAll(
      '<div class="mr-auto flex max-w-md flex-[2_1_18rem] flex-col items-start gap-4">',
      '<div class="mr-auto max-w-md flex-[2_1_18rem]">',
    )
}

export function productionEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' }
  for (const name of ['DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'VITEST', 'VITEST_MODE', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'TEST']) {
    delete env[name]
  }
  return env
}
