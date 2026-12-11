# Changesets

Every change to a published package (`@masia-media-lab/spec`, `@masia-media-lab/studio-tools`) needs a changeset: a small
markdown file that says which packages change, by how much (patch, minor or major) and what to write in the changelog.

```bash
pnpm changeset
```

Commit the file with the change. When changesets reach `main`, the release workflow opens or updates a "Version packages"
pull request that bumps the versions and writes the changelogs. Merging that pull request publishes to npm.
See [`docs/releasing.md`](../docs/releasing.md).
