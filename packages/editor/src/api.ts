/*
 * The editor API. It lives in `api/`: `router.ts` has the table of routes, and each other file one subject. This file
 * keeps the names it has always had for the code that imports them.
 */
export { handleEditorRequest, type HandleMeta } from './api/router.js'
export { VERSION_PAGE_SIZE } from './api/versions.js'
