#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { unsupportedNode } from './node-version.js'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }
const problem = unsupportedNode(process.versions, pkg.engines.node)

if (problem) {
  console.error(problem)
  process.exitCode = 1
} else {
  try {
    // Loaded only now: the prompts import names that an old Node.js lacks, which ends in a SyntaxError before any check.
    const { create } = await import('./create.js')
    process.exitCode = await create()
  } catch (error) {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
    process.exitCode = 1
  }
}
