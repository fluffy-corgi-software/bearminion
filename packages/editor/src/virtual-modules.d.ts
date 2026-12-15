/** The module `bearminionHostedEditor` generates: the site's editor, the sign-in mode and the theme's preview. */
declare module 'virtual:bearminion/editor' {
  type Editor = import('./hosted-editor.js').HostedEditor
  const editor: Editor | ((context: { request: Request; locals: object }) => Editor | Promise<Editor>)
  export { editor }
  export const signIn: 'required' | 'optional'
  /** Whether the public site's addresses end in `/`, from its Astro config. */
  export const slashPolicy: import('./public-path.js').SlashPolicy
  /** The release's sections, read from the registry when the editor was built. */
  export const releaseSections: import('./site-status.js').ReleaseSection[]
  /** How the public site's redirects reach visitors, read from the project when the editor was built. */
  export const redirectDelivery: import('./api-types.js').RedirectDelivery
  /** Loads the theme's preview renderer. `undefined` when the site has none. */
  export const preview: (() => Promise<import('./preview.js').ThemePreview>) | undefined
}
