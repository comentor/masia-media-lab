# Releasing

Two packages are released to npm under the `@masia-media-lab` scope (none is out yet: the first release follows the one-time
setup below):

| Package | What it is |
|---|---|
| [`@masia-media-lab/spec`](../spec/) | FilmSpec v1: the schema, validation, derived time, camera model and the pure edit ops |
| [`@masia-media-lab/studio-tools`](../tools/) | The 45 studio tools of `REGISTRY` (`tools/src/registry.ts`) and the `FilmStore` port they run on, with a JSON-file store and an in-memory store |

Everything else in the workspace is `"private": true` and is never published. A new package joins the release by dropping
`"private": true`, getting a `build` script (`node ../scripts/build-lib.mjs`), a `publishConfig.exports` map that points into
`dist/`, and an entry in the root `build` script.

## How the sources and the published files differ

In the repository a package's `exports` point at `src/*.ts`, so tests, the editor and the dev server run on the sources with no
build step. The `publishConfig` block in each published package replaces `exports`, `main` and `types` with the compiled files in
`dist/` when the package is packed. `pnpm check:packages` is the guard: it packs every public package, installs the tarballs
into an empty project, imports every entry point in Node and type-checks a consumer file against the shipped `.d.ts` files with
`skipLibCheck` off. CI runs it on every push.

## Making a release

1. In the pull request that changes a published package, run `pnpm changeset`, pick the packages and the bump (patch, minor,
   major) and write one line for the changelog. Commit the generated file in `.changeset/`.
2. When the pull request is merged, the `Release` workflow opens or updates a pull request titled "Version packages" that applies
   the bumps and writes `CHANGELOG.md` for each package.
3. Merging that pull request runs the publish job: type check, tests of both packages, build, `check:packages`, then
   `changeset publish`, which publishes every public package whose version is not on npm yet, with a provenance statement.

The Version packages pull request is opened by the workflow's own token, and GitHub does not start other workflows for pull
requests made that way. Close and reopen it once to run CI on it.

## Publishing without a token

There is no npm token in this repository's settings, and none should be added. The publish job asks GitHub for a short-lived
identity (`id-token: write`) and npm checks it against the trusted publisher configured on each package: the repository, the
workflow file name (`release.yml`) and, optionally, an environment name. That needs npm 11.5.1 or newer, which Node 24 ships.
Provenance is attached by the workflow (`NPM_CONFIG_PROVENANCE`), not by a setting in a package, so a manual publish from a
laptop is not refused.

One-time setup on GitHub, by an owner of the repository: under Settings → Actions → General → Workflow permissions, tick
"Allow GitHub Actions to create and approve pull requests" and keep the default permissions read-only. Without it the
`Release` workflow cannot open the Version packages pull request and fails on every push to `main`. The workflow asks for
write access in its own job, so nothing else gets it. The same from a terminal:
`gh api -X PUT repos/<owner>/masia-media-lab/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=true`.

One-time setup on npmjs.com, by an owner of the scope:

1. Create the `masia-media-lab` organization (the free plan is enough for public packages) and turn on two-factor authentication
   for your account.
2. Trusted publishing can only be attached to a package that already exists, so each package gets one manual first publish of
   the version in its `package.json` (`0.0.0` before the first release), from a clean checkout of `main`:

   ```bash
   pnpm install --frozen-lockfile && pnpm build
   npm login
   pnpm --filter ./spec --filter ./tools publish --access public --no-git-checks --otp <code>
   ```

3. On each package's settings page, under "Trusted Publisher", choose GitHub Actions and enter the repository owner, the
   repository `masia-media-lab` and the workflow file `release.yml`; leave the environment empty. Under "Allowed actions" tick
   `npm publish`: a configuration made now allows only `npm stage publish` by default, which waits for a maintainer's approval
   with two-factor authentication. The same from a terminal (npm 11.15 or newer):
   `npm trust github <package> --file release.yml --repo <owner>/masia-media-lab --allow-publish`.
4. A new configuration expires unless a publish through it succeeds within two days. So do step 3 and then merge the pending
   Version packages pull request, which publishes the first real release with a provenance statement.
5. Optional: under "Publishing access" choose "Require two-factor authentication and disallow tokens".

If a publish run fails after the configuration exists, fix the cause and start the `Release` workflow by hand on `main`
(`workflow_dispatch`): it publishes whatever is not on npm yet.

## Toolchain

`packageManager` in the root `package.json` pins pnpm, `.node-version` pins Node, and `engines` states the floor (Node 22,
pnpm 10). CI reads both files instead of repeating the versions, and tests on Node 22 and 24 on Ubuntu, and on Windows every
package but the export and the gates (those need ffmpeg and Chromium). Every action in the workflows is pinned to a full
commit SHA.
