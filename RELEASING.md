# Releasing Capabilities

CI checks builds, tests, and an offline package install on Linux and Windows using Node 22.18 and 24. Commit a version bump, check CI, and use a signed version tag that matches `package.json`. In the examples below, replace `v0.17.3` with the tag you're releasing.

## Publish a GitHub release

Before tagging, add a `## vX.Y.Z` section to [CHANGELOG.md](CHANGELOG.md). Describe user-facing changes and bug fixes with commit links. Credit the author and committer from Git and include co-authors where the commits record them.

```sh
git tag -s v0.17.3 -m "Capabilities 0.17.3"
git push origin v0.17.3
```

Open [GitHub Releases](https://github.com/swzv/capabilities/releases/new), choose the pushed tag, add the notes, and click **Publish release**. Publishing a stable release starts the Release workflow. It builds and tests the tagged checkout, attaches the prebuilt `.tgz` or checks the existing asset against the build, then publishes that tarball to npm. The workflow leaves drafts and prereleases alone.

You can also use the Release workflow to create the GitHub release and fill in its notes from the tagged changelog. It publishes to npm in the same run because GitHub suppresses release events created with the workflow token. [GitHub workflow token behavior](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)

```sh
gh workflow run release.yml --ref main -f tag=v0.17.3
```

## Set up npm publishing

On npmjs.com, open the `@swzv/capabilities` package settings. Under **Trusted Publisher**, select **GitHub Actions**, then enter these values and save.

| Setting | Value |
| --- | --- |
| Organization or user | `swzv` |
| Repository | `capabilities` |
| Workflow filename | `release.yml` |
| Environment name | Leave blank |
| Allowed actions | Enable **Allow npm publish** |

The job authenticates through GitHub Actions OIDC. After this one-time setup, releases publish directly without manual npm approval. [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)

Plugin distribution comes from the repository's Codex and Claude Code plugin manifests.
