# Releasing Capabilities

CI checks builds, tests, and an offline package install on Linux and Windows using Node 22.18 and 24. Commit a version bump, check CI, and use a signed version tag that matches `package.json`.

```sh
git tag -s v0.17.0 -m "Capabilities 0.17.0"
git push origin v0.17.0
gh workflow run release.yml --ref main -f tag=v0.17.0
```

The Release workflow builds and tests the tagged checkout. A separate publishing job uploads its npm tarball to a GitHub Release. Users can install that asset locally with npm. [Running a GitHub workflow manually](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

The package is distributed through GitHub release assets by this workflow. Plugin distribution comes from the repository's Codex and Claude Code plugin manifests.
