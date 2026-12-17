import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const UI = path.resolve(import.meta.dirname, '../src/ui')

describe('the editor UI', () => {
  it('talks to the server through api-client.ts only, so the language and failures are handled in one place', () => {
    const files = fs.readdirSync(UI, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file))
    const calling = files.filter((file) => /\b(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(fs.readFileSync(path.join(UI, file), 'utf8')))
    expect(calling).toEqual(['api-client.ts'])
  })
})
