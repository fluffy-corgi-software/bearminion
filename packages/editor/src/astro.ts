/**
 * `bearminion/astro`: the server side. The dev-only Astro integration, the content store it writes through, and the
 * loaders `astro.config.ts` uses before content collections exist. Node only.
 *
 * ```ts
 * import bearminion, { loadContent } from 'bearminion/astro'
 * ```
 */
import { bearminion } from './integration.js'

export { bearminion }
export default bearminion
export type { BearminionIntegration } from './integration.js'

export type { BearminionOptions, EditorContext } from './options.js'

export { createFileStore } from './store.js'
export { StoreError, StoreKeyError } from './store-error.js'
export { githubStore } from './github-store.js'
export type { GithubStoreOptions } from './github-store.js'
export type { ContentStore, FileStoreOptions, StoreOperation, UploadStore } from './store.js'

export { loadContent, loadLocaleSite, loadPages, loadSite } from './load.js'
export type { LoadOptions, LoadedContent, LocaleContent } from './load.js'

export { bearminionHostedEditor } from './hosted-integration.js'
export type { HostedEditorIntegrationOptions } from './hosted-integration.js'
