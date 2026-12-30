import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../templates/default')
const dist = path.join(root, 'dist')

describe('production build', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
      cwd: root,
      stdio: 'pipe',
      env: process.env,
    })
  }, 180_000)

  it('does not emit bearminion editor code', () => {
    const hits: string[] = []
    walk(dist, (file) => {
      if (!/\.(html|js|mjs|css|json|txt|svg|xml)$/.test(file)) return
      const text = fs.readFileSync(file, 'utf8')
      if (
        text.includes('__bearminion') ||
        text.includes('bearminion-content-reload') ||
        text.includes('handleEditorRequest') ||
        text.includes('bearminion-editor-client') ||
        text.includes('virtual:bearminion-editor') ||
        // The hosted editor belongs to a separate deployment, never to the public static site.
        text.includes('virtual:bearminion/editor') ||
        text.includes('createHostedEditor') ||
        text.includes('createHostedMiddleware') ||
        text.includes('mountEditor') ||
        text.includes('bm-inspector')
      ) {
        hits.push(path.relative(dist, file))
      }
    })
    expect(hits).toEqual([])
    // The theme workshops are dev-only routes, and so are the section previews the docs build for themselves.
    for (const page of ['style-guide', 'variants', 'section-preview']) {
      expect(fs.existsSync(path.join(dist, page))).toBe(false)
      expect(fs.existsSync(path.join(dist, `${page}.html`))).toBe(false)
    }
  })

  it('keeps the fonts out of the stylesheet, which every page waits for', () => {
    const [styles, fonts]: [string[], string[]] = [[], []]
    walk(dist, (file) => {
      if (file.endsWith('.css')) styles.push(fs.readFileSync(file, 'utf8'))
      if (file.endsWith('.woff2')) fonts.push(file)
    })
    expect(styles.length).toBeGreaterThan(0)
    expect(styles.filter((css) => css.includes('data:font'))).toEqual([])
    expect(fonts.length).toBeGreaterThan(0)
  })
})

function walk(directory: string, visit: (file: string) => void): void {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) walk(full, visit)
    else if (entry.isFile()) visit(full)
  }
}
