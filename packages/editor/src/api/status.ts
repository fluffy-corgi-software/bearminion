import type { EditorContext } from '../editor-context.js'
import { buildSiteStatus, releaseCatalog } from '../site-status.js'
import { VERSION } from '../version.js'
import { json } from './body.js'

/** `/status`: the installed version and the site's sections, compared with the release where that is possible. */
export async function getStatus(context: EditorContext): Promise<Response> {
  // A hosted editor has no copy of the site's files to compare: it lists the sections the site registers, and the
  // release's others when its build read them.
  const catalog = releaseCatalog()
  return json(
    200,
    context.siteStatus
      ? await context.siteStatus()
      : buildSiteStatus({ version: VERSION, mode: 'hosted', sections: context.sections, ...(catalog ? { catalog } : {}) }),
  )
}
