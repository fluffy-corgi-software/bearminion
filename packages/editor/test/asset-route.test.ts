import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ASSETS_ROUTE } from '../src/asset-paths.js'
import { createMigrator } from '../src/migrate.js'
import { createEditorMiddleware, missingImageSvg } from '../src/middleware.js'
import type { EditorContext } from '../src/options.js'
import { createFileStore } from '../src/store.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const cleanup: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const step of cleanup.splice(0)) step()
})

/** The editor middleware on a local port, over a project with one image at src/assets/uploads/here.png. */
async function serve(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-assets-'))
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src', 'assets', 'uploads')
  fs.mkdirSync(uploadsDir, { recursive: true })
  fs.writeFileSync(path.join(uploadsDir, 'here.png'), PNG)
  // An image that is there and must not be served: a request for a file that does not exist proves nothing.
  fs.mkdirSync(path.join(root, 'private'))
  fs.writeFileSync(path.join(root, 'private', 'secret.png'), PNG)
  const context: EditorContext = {
    root,
    contentDir,
    uploadsDir,
    videosDir: path.join(root, 'public', 'videos'),
    maxVideoBytes: 50 * 1_048_576,
    maxImageBytes: 5 * 1_048_576,
    imageConvert: null,
    pageRules: { rename: true, delete: true },
    sections: sectionRegistry,
    site: siteDefinition,
    store: createFileStore({ root, contentDir, uploadsDir }),
    migrator: createMigrator(),
    theme: defaultTheme,
    git: false,
  }
  const middleware = createEditorMiddleware(context)
  const server = http.createServer((req, res) =>
    middleware(req, res, () => {
      res.statusCode = 418
      res.end()
    }),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => {
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${ASSETS_ROUTE}?src=`
}

describe('dev asset route', () => {
  it('serves an image that exists', async () => {
    const base = await serve()
    const response = await fetch(`${base}src/assets/uploads/here.png`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
  })

  it('answers a missing image with a placeholder that names the file, so the page shows it', async () => {
    const base = await serve()
    const response = await fetch(`${base}src/assets/uploads/gone.png`)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('image/svg+xml')
    const body = await response.text()
    expect(body).toContain('Missing image')
    expect(body).toContain('gone.png')
  })

  it('answers HEAD without a body, so the editor can ask whether a file exists', async () => {
    const base = await serve()
    const present = await fetch(`${base}src/assets/uploads/here.png`, { method: 'HEAD' })
    const gone = await fetch(`${base}src/assets/uploads/gone.png`, { method: 'HEAD' })
    expect([present.status, gone.status]).toEqual([200, 404])
    expect(await gone.text()).toBe('')
  })

  it('refuses a request to another host name, and one another site sends', async () => {
    const url = new URL(`${await serve()}src/assets/uploads/here.png`)
    // `fetch` does not let a Host header through.
    const status = (headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve, reject) => {
        http
          .get(url, { headers }, (response) => {
            response.resume()
            resolve(response.statusCode)
          })
          .on('error', reject)
      })
    expect(await status({ host: url.host })).toBe(200)
    expect(await status({ host: url.host, origin: url.origin })).toBe(200)
    expect(await status({ host: 'rebound.example:4321' })).toBe(403)
    expect(await status({ host: url.host, origin: 'https://evil.example' })).toBe(403)
    expect(await status({ host: url.host, 'sec-fetch-site': 'cross-site' })).toBe(403)
  })

  it('refuses paths outside the image folders and other methods', async () => {
    const base = await serve()
    expect((await fetch(`${base}content/site.json`)).status).toBe(404)
    for (const src of ['src/assets/../../private/secret.png', 'src/assets/uploads/../../../private/secret.png', 'private/secret.png']) {
      const response = await fetch(`${base}${encodeURIComponent(src)}`)
      expect([response.status, await response.text()], src).toEqual([404, 'not found'])
    }
    expect((await fetch(`${base}src/assets/uploads/here.png`, { method: 'POST' })).status).toBe(405)
  })

  describe('when the file cannot be read after all', () => {
    /** The next image read gives `first`, then fails, as a file that is taken away or locked does. */
    const failing = (first?: Uint8Array) =>
      vi.spyOn(fs, 'createReadStream').mockImplementationOnce(() => {
        let sent = first === undefined
        const stream = new Readable({
          read() {
            if (sent) {
              setTimeout(() => stream.destroy(new Error('EACCES')), 20)
              return
            }
            sent = true
            this.push(first)
          },
        })
        return stream as unknown as fs.ReadStream
      })

    it('answers 500, and the server goes on', async () => {
      const base = await serve()
      failing()
      expect((await fetch(`${base}src/assets/uploads/here.png`)).status).toBe(500)
      expect((await fetch(`${base}src/assets/uploads/here.png`)).status).toBe(200)
    })

    it('cuts the answer off when part of it is already sent', async () => {
      const base = await serve()
      failing(PNG.subarray(0, 8))
      const response = await fetch(`${base}src/assets/uploads/here.png`)
      expect(response.status).toBe(200)
      await expect(response.arrayBuffer()).rejects.toThrow()
      expect((await fetch(`${base}src/assets/uploads/here.png`)).status).toBe(200)
    })
  })

  it('escapes the file name in the placeholder', () => {
    expect(missingImageSvg('src/assets/a<b>&.png')).toContain('a&#60;b&#62;&#38;.png')
  })
})
