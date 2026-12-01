# Releasing Capabilities

CI checks builds, tests, and an offline package install on Linux and Windows using Node 22.18 and 24. Commit a version bump, check CI, and use a signed version tag that matches `package.json`. In the examples below, replace `v0.17.1` with the tag you're releasing. The first scoped release is `v0.17.1`.

## Publish a prebuilt GitHub release

Before tagging, add a `## vX.Y.Z` section to [CHANGELOG.md](CHANGELOG.md). Describe user-facing changes and bug fixes with commit links. Credit the author and committer from Git and include co-authors where the commits record them. The workflow uses that section for the GitHub release notes and falls back to GitHub's generated notes for tags without a section.

```sh
git tag -s v0.17.1 -m "Capabilities 0.17.1"
git push origin v0.17.1
gh workflow run release.yml --ref main -f tag=v0.17.1
```

The Release workflow builds and tests the tagged checkout, then uploads the prebuilt `.tgz` to GitHub Releases. Re-running the workflow checks an existing asset against the new build. Users can [install the release globally](INSTALL.md#from-a-github-release) without building it from source. [Running a GitHub workflow manually](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

## Set up npm publishing

1. If the package does not exist on npm yet, run the GitHub-only release above. Sign in to npm with an account with publishing rights for the npm scope `@swzv` and two-factor authentication enabled, then publish that exact release tarball once. Complete the npm approval prompt if requested.

   ```sh
   gh release download v0.17.1 --repo swzv/capabilities --pattern swzv-capabilities-0.17.1.tgz
   npm login --registry=https://registry.npmjs.org
   npm publish ./swzv-capabilities-0.17.1.tgz --access public --registry=https://registry.npmjs.org
   ```

2. On npmjs.com, open the `@swzv/capabilities` package settings. Under **Trusted Publisher**, select **GitHub Actions**, then enter these values and save.

   | Setting | Value |
   | --- | --- |
   | Organization or user | `swzv` |
   | Repository | `capabilities` |
   | Workflow filename | `release.yml` |
   | Environment name | Leave blank |
   | Allowed actions | Enable **Allow npm publish** |

   The job authenticates through GitHub Actions OIDC. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

3. For the next version, push a new signed tag and opt in to publishing the same tarball to npm. npm accepts each package version once.

   ```sh
   gh workflow run release.yml --ref main -f tag=v0.17.2 -f publish_npm=true
   ```

Plugin distribution comes from the repository's Codex and Claude Code plugin manifests.
