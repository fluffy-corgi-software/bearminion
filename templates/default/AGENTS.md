# Working in this BearMinion site

For an AI assistant helping the person who owns this site. The first rule is about secrets; read it before touching anything that has a key in it.

## Secrets: never see them, never write them down

- **Never ask the person to paste a key, token, password or webhook URL into the chat.** If one appears anyway, do not repeat it, do not put it in any file, and tell them to revoke it at the service and create a new one. A key that was typed into a chat is no longer private.
- **Do not open `.env` or any `.env.*` file** (`.env.example` is fine: it holds names only). Do not `cat`, `grep` or print them, and do not print the environment. To learn whether a name is set locally, run `npx bearminion check form`: it reports names, never values.
- **Never write a secret value into a file that git tracks:** `src/`, `wrangler.jsonc` (including `vars`), `netlify.toml`, `vercel.json`, `.env.example`, a README, a commit message, a log. The person types the value into the place where it belongs, not you.
- **Where a secret goes:** the host's dashboard settings (Vercel and Netlify: Environment Variables; Cloudflare: the Worker's Settings, as a Secret), and `.env` for `astro dev`. A host's command line is fine only when it asks for the value at a prompt (`npx wrangler secret put NAME`, `vercel env add NAME`), never as an argument, which lands in shell history.
- **What counts as a secret:** `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, anything ending in `_KEY`, `_SECRET` or `_TOKEN`, and webhook URLs. Never give one a `PUBLIC_` prefix: Astro writes `PUBLIC_` values into the built page for everyone to read. The Turnstile site key (`PUBLIC_TURNSTILE_SITE_KEY`) is the one public value here.
- **Addresses are not secrets, but they are public in a public repository.** `CONTACT_FROM` and `CONTACT_TO` live under `vars` in `wrangler.jsonc` on Cloudflare. Ask whether the repository is private before putting real addresses there.
- Before every commit, check `git status` and `git diff --staged` for a `.env` file or a value that looks like a key.

## Setting up the Contact form

Do these in order. Work from the command line, and never say the form works until the person tells you a real message arrived.

1. **Ask first:** where the site runs (Vercel, Netlify or Cloudflare Workers) and which service sends the message. `npx bearminion add form --list` shows what the command writes. Today that is `resend`; other services in the [Forms guide](https://docs.bearminion.com/forms) are untested examples.
2. **Write the files:** `npx bearminion add form resend --host <host> --dry-run`, then without `--dry-run`. A site without the Contact section gets it from the same command; then the person adds it to a page in the editor (Add section, Contact). A file the person changed is not replaced unless they agree to `--overwrite`.
3. **Check the files:** `npx bearminion check form --host <host>`. It reads the project and writes nothing. Fix each problem it names and run it again until none is left.
4. **Ask about everything you cannot see.** The check cannot read the host's settings or the service's account. Ask these one at a time, wait for a yes to each, and do not skip one because it is probably done:
   - The Resend account exists, an API key was created, and the domain behind `CONTACT_FROM` is verified. Until then Resend sends only from `onboarding@resend.dev` and only to the account owner.
   - `RESEND_API_KEY`, `CONTACT_FROM` and `CONTACT_TO` are set on the host. On Vercel and Netlify: in Environment Variables, for Production and Preview. On Cloudflare: the key as a Secret, the two addresses under `vars` in `wrangler.jsonc`.
   - The site was deployed again after they were set. A new value reaches only a new deploy.
   - Turnstile, if they use it: `PUBLIC_TURNSTILE_SITE_KEY` was set where the site is built, and `TURNSTILE_SECRET_KEY` on the server. Both or neither; with the secret alone every message is refused.
   - A message sent from the deployed site arrived in the inbox (look in spam too).
5. **When it fails,** ask for the error line from the host's function log (not the environment), and read the table in the Forms guide's Troubleshooting page. Most failures are a variable that is missing on the host, a deploy that did not happen after setting it, or an import without `.js`.

## Content files

Content lives in `content/` as JSON. The person edits it in the dev editor (`npm run dev`, then click a text on the page), and you can edit the files. What is unsaved in an open editor is not in the files, so ask the person to save first.

- **Where things are.** A page is `content/pages/<slug>.json`, and `slug` is its address (`index` is the home page). `content/site.json` has the name, the header, the footer, the colours and the default SEO. With content types, an entry is `content/<type>/<slug>.json`, with a `fields` object of its own, and a single document `content/singles/<type>.json`. Another language has the same folders in `content/<code>/`.
- **A page** looks like this:

```json
{
  "schemaVersion": 3,
  "sections": [
    {
      "id": "hero",
      "props": {
        "heading": "We repair bicycles.",
        "marks": [{ "end": 18, "italic": true, "start": 10 }],
        "sub": "Bring yours **before nine** and ride it home at five. [See the prices](/prices)."
      },
      "tone": "base",
      "type": "hero",
      "variant": "centered"
    }
  ],
  "seo": { "description": "A bicycle workshop in the old town.", "title": "Bicycle repairs" },
  "slug": "repairs",
  "status": "draft",
  "title": "Repairs"
}
```

- **Sections.** `type` is one of the directories in `src/components/sections/` (`textImage` is `text-image/`). Its `definition.ts` has the schema of `props`, the variants, and `defaults`, a complete example. Every section of a page has an `id` of its own. Keep the `id` of a section you change: History follows a section by it.
- **Texts.** A heading is plain text, and `marks` style parts of it: `start` is the position of the first character, `end` the one after the last. When you change a heading, work its marks out again, or the wrong words are styled. Longer texts are Markdown, never HTML.
- **Drafts.** `"status": "draft"` keeps a page out of the build, the lists and the sitemap; without it the next build publishes the page. Give it to a page you create, unless the person asked for it to go live. An entry whose type has a `draft` field, as the blog has, keeps it there instead: `"fields": { "draft": true }`.
- **`schemaVersion`** says which shape a file has. The site brings an older file up to date when it reads it, so never raise the number by hand. A new file takes the one in `src/lib/content-model.ts`.
- **Images** come from `src/assets/uploads/` only. Put the file there and write `"image": { "alt": "What it shows", "src": "src/assets/uploads/shop.webp" }`. PNG, JPEG, WebP, GIF and AVIF work, and the name takes letters, digits, `.`, `_` and `-`.
- **Generated code.** Do not edit `definitions.gen.ts` and `components.gen.ts` in `src/components/sections/`. After adding, renaming or removing a directory there, run `npx bearminion sync`.
- **Check it.** `npm run build` reads every file against the schemas, and names the file and the field that is wrong.

## Adding to the site, and updating it

Each command lists the files it is about to write. `--dry-run` stops there, and where there is no terminal to ask in, only `--yes` lets it write. Files the person changed are left alone: do not pass `--overwrite`, which replaces them, or `--styles`, which replaces the site's fonts and colours, unless the person agrees. `npx bearminion --help` has every option.

| To | Run |
| --- | --- |
| Add a section | `npx bearminion add <section>`; `npx bearminion add --list` names them |
| Add a blog | `npx bearminion add blog` |
| Add another kind of content | `npx bearminion add type projects --field year:number`, or `--kind single` for one page at a fixed address |
| File entries under categories or tags | `npx bearminion add taxonomy tags --to blog` |
| Add a language | `npx bearminion add locale de` |
| Have Vercel answer the redirects made in the editor | `npx bearminion add redirects` |
| Let people edit online, signed in with GitHub | `npx bearminion add hosted` |
| See which files are behind the installed release | `npx bearminion status` |
| Update the starter's files outside the sections | `npx bearminion add site-files` |

## Other work on this site

- Run `npm run build` before saying a change is done.
- Guides: https://docs.bearminion.com. [Content files](https://docs.bearminion.com/content) has every field of a page and of `site.json`, and [Update your site](https://docs.bearminion.com/updating) the steps for a new release.
