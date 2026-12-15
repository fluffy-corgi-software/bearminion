import { editor, preview, redirectDelivery, releaseSections, signIn, slashPolicy } from 'virtual:bearminion/editor'
import { type HostedMiddleware, createHostedMiddleware } from './hosted-middleware.js'
import { setSlashPolicy } from './public-path.js'
import { setBuiltRedirectDelivery, setReleaseSections } from './site-status.js'

// Links the editor's server draws take the form of the public site's addresses, read from its config at build time.
setSlashPolicy(slashPolicy)
// Site status lists the release's sections the site does not have yet, read from the registry at build time.
if (releaseSections.length > 0) setReleaseSections(releaseSections)
// The Redirects screen says whether the public site's host sends them as real redirects.
setBuiltRedirectDelivery(redirectDelivery)

/*
 * The middleware `bearminionHostedEditor` registers. The site's editor module (see the integration's `module` option) may
 * export the editor itself or a function that builds it from the first request, for hosts that hand over secrets per
 * request. Built once per server instance.
 */

let ready: Promise<HostedMiddleware> | undefined

export const onRequest = async (context: { request: Request; locals: object }, next: () => Promise<Response>): Promise<Response> => {
  ready ??= Promise.resolve(typeof editor === 'function' ? editor(context) : editor).then((built) =>
    createHostedMiddleware(built, { signIn, ...(preview ? { preview } : {}) }),
  )
  try {
    return await (await ready)(context, next)
  } catch (error) {
    // A failure while building the editor (a missing secret, say) must not stick for the life of the instance.
    ready = undefined
    throw error
  }
}
