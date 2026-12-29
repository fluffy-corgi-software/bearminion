import type { EditorContext } from './editor-context.js'
import type { ContentStore, StoreOperation } from './store-core.js'

/*
 * The editor API in another locale. The handlers read and write `pages/about.json`, `blog/hello.json`, as they always
 * have; in `de` the store under them puts those keys one folder down (`de/pages/about.json`). The site settings
 * (`site.json`, `site.<code>.json`), the redirects (`redirects.json`), what the image library knows (`media.json`,
 * `media.<code>.json`), root keys (`/src/...`) and the uploads are the same in every language and pass through.
 */

const SHARED = /^(?:(?:site|media)(?:\.[a-z0-9-]+)?|redirects)\.json$/

/** True for a key that is the same in every locale. */
export function isSharedKey(key: string): boolean {
  return key.startsWith('/') || SHARED.test(key)
}

/**
 * The pull-request scope of an edit in `code`, so a German edit never lands in the English one's pull request:
 * `page:about` is `page:de:about`, `site` is `site:de`, `blog:_listing` is `blog:de:_listing`. Uploads are shared.
 */
export function localizeScope(scope: string, code: string): string {
  if (scope === 'uploads') return scope
  const at = scope.indexOf(':')
  return at === -1 ? `${scope}:${code}` : `${scope.slice(0, at)}:${code}:${scope.slice(at + 1)}`
}

/** `store`, with every content key moved under `code/`. */
export function localeStore(store: ContentStore, code: string): ContentStore {
  const at = (key: string) => (isSharedKey(key) ? key : `${code}/${key}`)
  const wrapped: ContentStore = {
    read: (key) => store.read(at(key)),
    exists: (key) => store.exists(at(key)),
    list: (dir) => store.list(at(dir)),
    apply: (operations: readonly StoreOperation[]) =>
      store.apply(operations.map((operation) => ({ ...operation, key: at(operation.key) }))),
    uploads: store.uploads,
    ...(store.modified ? { modified: (key: string) => store.modified?.(at(key)) ?? Promise.resolve(undefined) } : {}),
    ...(store.videos ? { videos: store.videos } : {}),
    ...(store.assetExists ? { assetExists: store.assetExists.bind(store) } : {}),
    ...(store.readAsset ? { readAsset: store.readAsset.bind(store) } : {}),
    ...(store.versions ? { versions: store.versions } : {}),
  }
  if (store.scoped) {
    const scoped = store.scoped.bind(store)
    wrapped.scoped = (scope, from) =>
      localeStore(scoped(localizeScope(scope, code), from === undefined ? undefined : localizeScope(from, code)), code)
  }
  return wrapped
}

/** The context of the editor API in `code`, a locale other than the default. Keeps the default's context for the shared files. */
export function localeContext(context: EditorContext, code: string): EditorContext {
  // Its own addresses where the content model translates them (`/pl/wpisy/...`), the default's otherwise.
  const types = context.typesIn?.(code) ?? context.types
  return { ...context, store: localeStore(context.store, code), locale: code, defaultContext: context, ...(types ? { types } : {}) }
}
