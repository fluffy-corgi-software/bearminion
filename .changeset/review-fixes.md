---
"bearminion": patch
"create-bearminion": patch
---

Fixes from a review of the whole package. Nothing in your site's files has to change: update the package.

**Your work in the editor**

- **Duplicating, deleting or publishing an entry from a list no longer throws away unsaved edits** to the page that is open. Only the lists are read again.
- **A click on a link in a rich text opens that link.** A link written in inline code or in `***bold italic***` before it was counted too, so the editor opened and changed the wrong one.
- **A page that cannot be loaded says so, and why.** Every failure read as "this address is not a content document".

**Content**

- **A category cannot get the slug `page`** through a change of slug either. It was accepted, and then none of the taxonomy's terms loaded.
- **Translating a single that was never saved** is refused while it lacks the fields its type requires. The copy stopped the next build.
- **An image is not deleted while a content file cannot be read**, as it may be used there. `DELETE /images/:filename` answers `409` `usage_unknown` and names the files.
- An image or video that is there but cannot be deleted, a locked file say, is no longer reported as not found.

**Forms and the hosted editor**

- **A post from a page without JavaScript can no longer be sent on to another site.** An address on your own host starting with `//` became the address of another one in the redirect.
- **A failed sign-in says why:** GitHub refused the app, the code expired, or GitHub could not be reached. GitHub's error code goes to the server log, never the secret.

**Development**

- An image that cannot be read no longer stops `astro dev`.
- `npx bearminion add locale` stops on a `content/site.json` it cannot read, where it took the site for English.
- A damaged `bearminion.lock.json`, or one a newer release wrote, is refused with the reason, and Site status shows it. It called every section up to date.
- `/rename` and `/save` refuse a new slug with the same answers.
- Types: `CreateEntryRequest` and `CreatePageRequest` are one type now and include `status` and `fields`. `ContentReadError` has `missing`.
