---
"bearminion": minor
---

The hosted editor is much faster, and shows what it is waiting for.

- **Far fewer calls to GitHub.** A request looks the branch up once and reads everything from that commit, and files that did not change since an earlier request come from the server's memory. On a small site, saving one redirect went from 62 calls in a row to 10. `githubStore({ perRequest: true })` does the same for a store you make per request yourself.
- **A save online no longer waits 2.5 seconds** for a reload signal only the dev server sends.
- **Opening the editor's address starts on the page**, not on the screen that was open last in that tab. A reload still comes back to where you were.
- **Tablet and Mobile** stay covered by a loading note until the draft is in the frame, instead of showing the page twice. Switching between the two no longer loads the page again, and an unchanged draft is not drawn again. An edited listing or archive keeps its list of entries there.
- **Lists, History and the settings screens show grey placeholders while they load**, where a click did nothing visible before. New on Redirects works at once.
- **Saving and deleting a redirect, creating a page and deleting entries** show a spinner in the button; a redirect that takes longer says that it is being written to the repository.
- **The editor is there when the page appears.** Its script was downloaded again on every page and the page showed without it for a second. The browser now keeps it until the editor is updated, and draws the page with the editor in place (Firefox versions without render-blocking scripts may still show the page a moment earlier).
- **The 404 page can be edited online**, and an address that leads nowhere keeps the editor: it was left out of every page answered with 404.
