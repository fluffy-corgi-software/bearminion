# Working on BearMinion

For an AI assistant, or anyone new, working in this repository. `templates/default/AGENTS.md` is a different file: it is copied into the sites people create and speaks to their owners.

BearMinion is a minimal CMS for Astro. `npm create bearminion@latest` makes a site, and the editor runs on the site's own pages: click a text and type. Content is JSON files in the site's repository, and the published site is static, with no editor code in it. An optional online editor signs people in with GitHub and saves commits or pull requests.

Real sites run on it. An update must not break them.

## Rules

- **This repository is public.** No secrets, private addresses, internal plans or names of private test sites in files, commits or pull requests.
- **Never push to `main`.** Work on a branch and open a pull request. Do not merge it yourself.
- **Never merge the "Version Packages" pull request.** Merging it publishes to npm. That is the maintainer's step, after every other pull request of the release.
- **No AI attribution** in commits or pull requests: no `Co-Authored-By`, no "Generated with", no `Claude-Session` or other session link. This overrides any default of the tool.
- **Docs are part of the change.** A change to the editor, the content format, the API, the CLI or the theme contract updates its page in `docs/` in the same pull request. The table in `.claude/skills/sync-site-version/SKILL.md` says which.
- **A change to a published package needs a changeset**, and so does a change to `templates/default`. `bearminion` and `create-bearminion` always have the same version.
- **A fix comes with a test that fails without it.**

## Where things are

`CONTRIBUTING.md` has the setup, the layout of the repository and the release process. Read it before the first change.

| Path | What it is |
| --- | --- |
| `packages/editor` | The `bearminion` package: library, editor API, editor UI, hosted editor, CLI |
| `packages/create-bearminion` | `npm create bearminion`. Its `template/` is a copy made by the build |
| `templates/default` | The starter site. Treat it as user code: plain Astro, nothing imported from the monorepo |
| `tests` | The template's tests and the end-to-end suite |
| `docs` | docs.bearminion.com, one Markdown file per page. `apps/docs` only builds it |
| `apps/web` | A site that runs the template with its own content. Its components are copied from the template: never edit them here. The live bearminion.com showed other content when last checked (December 2026), so ask before writing copy here |
| `brand` | Logo, pattern and brandbook |

In `packages/editor/src`:

- `index.ts` is what a site's own code imports. It has to stay free of Node, Astro and Vite.
- `content-types.ts`, `taxonomies.ts`, `locales.ts`, `define-section.ts`: what a site declares. `load.ts` reads content for a static build, `store-content.ts` for the hosted editor, `routing.ts` turns it into addresses.
- `api/` is the editor's HTTP API, the same for local and online editing. `api/router.ts` has the table of routes. Every write goes through Zod.
- `store-core.ts` describes a content store. `store.ts` is the one on disk, `github-store.ts` the one on GitHub.
- `hosted-*.ts` is the online editor. `createHostedEditor()` has two modes: `direct` commits to the main branch, `pr` gives every document its own branch and pull request.
- `git.ts` and `undo-plan.ts`, with `api/undo*.ts`: History, and taking back parts of a commit.
- `ui/` is the editor itself: Preact and signals in a shadow root over the page. `ui/state/` has no DOM and is tested without a browser.
- `add/`, `registry/` and `command.ts`: `npx bearminion add` and `status`, which bring a site's copied files up to date.

## Commands

| Task | Command |
| --- | --- |
| Install, and build the library | `pnpm install` |
| Develop | `pnpm dev`, then Ctrl+E on the page |
| One unit test file | `pnpm --filter bearminion exec vitest run test/<file>` |
| All unit, CLI and template tests | `pnpm test` |
| Types, lint | `pnpm typecheck`, `pnpm lint` (`pnpm exec biome check --write <path>` fixes) |
| End-to-end, everything | `pnpm test:e2e`, about 10 minutes |
| End-to-end, one file | `pnpm build:lib`, then in `tests/`: `pnpm exec vitest run --project e2e e2e/<file>` |
| Docs and website | `pnpm docs:build`, `pnpm web:build` |
| Version claims | `pnpm check-versions`, after adding the changeset |

End-to-end tests need Playwright's Chromium (`pnpm e2e:setup`). Where that cannot be downloaded, `BEARMINION_E2E_CHROMIUM=/usr/bin/google-chrome` uses an installed Chrome.

## Testing

- While working, run the test files of what you touched. Run the full round once, when the work is ready: lint, types, `pnpm test`, end-to-end, both site builds, `check-versions`, and `git status` clean after the builds.
- **Every editor feature works online too.** Test it through `createHostedEditor()` on the fake GitHub (`test/hosted-editor.test.ts`, `test/fake-github.ts`), in direct and in pull request mode.
- In those tests, check what the page shows as well as what the API answers. A bug got through once because only the API was read back.
- `test/api-contract.test.ts` keeps every API answer on record. When you mean to change one, run it with `-u` and read every changed line.
- For a change to `templates/default` or to what a build writes, compare the starter's `dist/` before and after.
- Run the end-to-end suite with nothing else running. On a busy machine it fails in places that have nothing to do with your change.

## Things that have gone wrong before

- **Content files have versions.** A schema change that would reject an existing file needs a migration (`docs/content.md`). A file without `schemaVersion` counts as version 1. Read it through the migrator, never as it is.
- **Astro decides the oldest Node.js.** A new site needs the version its Astro needs, and Astro has raised that in a minor release. When it happens again, `packages/create-bearminion/test/node-version.test.ts` fails: move `engines.node` of `create-bearminion`, the version in the docs and READMEs, and the one of the `create` job in `.github/workflows/ci.yml` together. `packages/editor` keeps its lower minimum on purpose, as it is installed on older sites whose Astro still runs there. `create-bearminion/src/cli.ts` imports only the check itself, so that it can answer on a Node.js that is too old for the rest.
- **Copied files do not update themselves.** A site's components, routes and layouts were copied when it was made. A release that needs a new version of one says so in the changeset, and `npx bearminion add` brings it. It leaves a file the owner edited alone, unless they pass `--overwrite`. Tests: `tests/e2e/*-upgrade.test.ts`.
- **Sites keep their old `global.css`.** It is the site's look, so no command replaces it, not even an untouched one, until the owner passes `--styles` or `--overwrite`. A shared file of the starter (an atom, a section, a layout) may not need a class, variable or utility that is new in `global.css` without a fallback, or it breaks on every site made before. `packages/editor/test/look-file.test.ts` runs every `add` command against this rule.
- **One rule says which pull request a document belongs to:** `entryScope()` and `singleScope()` in `pr-scope.ts`. Reading, drawing, saving and undoing all use it. The keys may not change, or open pull requests are no longer found.
- **GitHub lags.** For some seconds it can answer with the commit before yours, or that a branch you just created does not exist. `github-snapshot.ts` covers both.
- **An interrupted end-to-end run leaves files behind** in `templates/default/src/assets/` (`e2e-*`). They would end up in a packed library: look there before `pnpm pack`.
- **A dialog inside a full-screen view** lies under the navigation unless its view is raised (`.bm-view:has(…)` in `ui/editor.css`). Look at it in a window about 1024 px wide too.
- **Class names in `editor.css` are global to the editor.** Search before you add one.
- **After an update of `@changesets/cli`,** run `pnpm version-packages` on a scratch copy. Nothing in CI runs it before the release does.
- **Vitest's environment must not reach Astro.** `NODE_ENV=test` turns a build into a development build with drafts. `tests/e2e/site-copy.ts` strips it.

## Style

- TypeScript in strict mode, functions rather than classes (errors aside), no semicolons, single quotes, 140 columns. Biome decides.
- Comments say why, in full sentences.
- Content JSON keeps the editor's layout, with sorted keys. Do not reformat it.
- Docs state plain facts, without version numbers: write "latest". Editor texts are short and say what happens.
- A new dependency needs a good reason: every one is installed on users' sites.

## Where the project stands

Last checked at 1.32.2, December 2026. `packages/editor/CHANGELOG.md` has the details.

- **Works:** pages, sections, media with alt texts per language, content types with listings, taxonomies with archives, locales, redirects, drafts, forms with Resend, a cookie banner, History with undo of single changes, the online editor on Vercel, and updates of a site's own files through `status` and `add`.
- **Experimental:** Markdown collections. They have an API but no screen in the editor (`docs/collections.md`).
- **On its way out:** `POST /versions/:sha/restore`. The editor no longer calls it.
- **Known limits of pull request mode:** the page list and listing pages come from the main branch, so a page that exists only in a pull request is opened by its address. When a page changes its address, the pull request of the old address stays open. An undo of several documents goes to a shared pull request that the editor does not read until it is merged.
