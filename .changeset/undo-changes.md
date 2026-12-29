---
"bearminion": patch
"create-bearminion": patch
---

History undoes what a commit did, part by part, and in pull request mode the editor shows what you saved.

No file of your site changes with this release: install it, and that is all. The one thing to look at is an open `bearminion/edits` pull request, see below.

**Undo changes…** replaces Restore in History. Restore put files back as they were *at* a commit, while the screen showed what the commit changed, so it could do nothing, bring back the wrong side, or drop later edits without a word.

- **Choose what to undo:** every change of the commit with a checkbox, and what the file says now and after the undo. The rest of the file stays as it is, later edits included. The undo is one new commit, which can be undone too.
- **Nothing newer is lost by accident.** A value edited again since, and an undo that deletes a page, are never ticked for you.
- **Pages come back.** A deleted page returns to its address with the images it needs, and the redirect written with the delete goes. A page that moved goes back as one page, with what was written to it since.
- **The checks of a save run first:** the schema, missing images, terms in use, addresses that are taken, page locks. When one fails, nothing is written.
- In History, long texts show the part that differs, a deleted page has no empty row, and a merge commit of a local project shows what it changed.

**Pull request mode** (`store: { mode: 'pr' }`)

- **A save goes to the pull request of its page**, as the docs said. It went to a shared one, `bearminion/edits`, which the editor does not read: after a reload the page showed its old content, and the next save wrote that over the first one.
- **The page is drawn from its pull request too**, and the header and footer from the one of the site settings. They came from the main branch.
- **A page that exists only in a pull request can be opened at its address and saved.** It was answered with "not found".
- The first save of a page no longer fails now and then with "GitHub could not find …": GitHub needs a moment to know a new branch.
- A page and the site settings saved together are two pull requests. A page that changes its address gets one under the new address, with everything that was pending at the old one.
- **If you have an open `bearminion/edits` pull request, merge or close it before you go on editing:** the editor does not show what is in it.

For stores of your own: the versions port has an optional `undo()`. Without it there is no Undo button. `POST /versions/:sha/restore` still answers and will be removed in a later minor.
