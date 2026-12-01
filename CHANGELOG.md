# Changelog

## v0.17.2

### Changed

- GitHub Releases now takes its notes from the matching changelog entry in the tagged checkout. The entry records what changed, which version shipped each fix, and who contributed. [68eb3eb](https://github.com/swzv/capabilities/commit/68eb3eb0287ef49379cbd100e768a8f68a75f53a)
- Added a changelog link to the README and updated the GitHub tarball installation example for this version.

### Credits

- **Commit author and committer** Ahmed Shafiq ([@swzv](https://github.com/swzv)).

[Compare v0.17.1 to v0.17.2](https://github.com/swzv/capabilities/compare/v0.17.1...v0.17.2)

## v0.17.1

The first public npm release of `@swzv/capabilities`. Install it globally to use the `capable` CLI.

```sh
npm install --global "@swzv/capabilities"
```

### Added

- Published the CLI and TypeScript SDK under `@swzv/capabilities`. The release workflow builds one prebuilt tarball for GitHub Releases and can also publish it through npm Trusted Publishing. [f4728da](https://github.com/swzv/capabilities/commit/f4728da)
- Added a copyable setup prompt for Codex, Claude Code, and other shell-based agents. The install guide now tells agents to install globally from npm and verify `capable` outside the checkout. [afc2818](https://github.com/swzv/capabilities/commit/afc2818) · [f03c299](https://github.com/swzv/capabilities/commit/f03c299)

### Fixes included from earlier versions

- Selecting the global scope now keeps project manifests and live bindings out of global plans and invocations. Project plans retain their global fallback. [71beba0](https://github.com/swzv/capabilities/commit/71beba0)
- Discovery bounds directory entries and total manifest bytes. The JSON interface enforces the UTF-8 response budget during encoding and skips object getters returned by handlers. [f856acd](https://github.com/swzv/capabilities/commit/f856acd) · [01f2e97](https://github.com/swzv/capabilities/commit/01f2e97)

These runtime fixes first landed in [v0.16.4](https://github.com/swzv/capabilities/compare/v0.16.3...v0.16.4). The changes since v0.17.0 cover packaging and documentation.

### Verification

- The release build passed the test suite and verified offline installation, the scoped SDK import, CLI JSON, and the bundled starter catalog. [Release build](https://github.com/swzv/capabilities/actions/runs/46556983761)

### Credits

- **Commit author and committer** Ahmed Shafiq ([@swzv](https://github.com/swzv)) for all three commits in this release.

[Compare v0.17.0 to v0.17.1](https://github.com/swzv/capabilities/compare/v0.17.0...v0.17.1)

## v0.17.0

### Added

- Shipped plugin manifests for Codex and Claude Code. Both use the same shell skill to discover capabilities, inspect invocation plans, and invoke approved capabilities. [3cf44fe](https://github.com/swzv/capabilities/commit/3cf44fe)
- Added Linux and Windows CI for Node.js 22.18 and 24, a release workflow that builds the tagged checkout, and offline installation and plugin-distribution checks. [5357982](https://github.com/swzv/capabilities/commit/5357982) · [f8c8f06](https://github.com/swzv/capabilities/commit/f8c8f06)

### Credits

- **Commit author and committer** Ahmed Shafiq ([@swzv](https://github.com/swzv)).
- **Co-author** Cursor on the Codex and Claude Code plugin manifests. [3cf44fe](https://github.com/swzv/capabilities/commit/3cf44fe)

[Compare v0.16.4 to v0.17.0](https://github.com/swzv/capabilities/compare/v0.16.4...v0.17.0)

## v0.16.4

### Fixed

- Isolated global discovery, planning, and invocation from project data. [71beba0](https://github.com/swzv/capabilities/commit/71beba0)
- Bounded directory enumeration and aggregate manifest reads. [f856acd](https://github.com/swzv/capabilities/commit/f856acd)
- Bounded JSON responses during UTF-8 encoding and avoided executing getters during serialization. [01f2e97](https://github.com/swzv/capabilities/commit/01f2e97)

### Added

- Added read-only scopes for embedding hosts and catalog search that uses only the index metadata. [518200d](https://github.com/swzv/capabilities/commit/518200d) · [fe09c5b](https://github.com/swzv/capabilities/commit/fe09c5b)

### Credits

- **Commit author and committer** Ahmed Shafiq ([@swzv](https://github.com/swzv)).
- **Co-author** Cursor on read-only scopes and catalog search. [518200d](https://github.com/swzv/capabilities/commit/518200d) · [fe09c5b](https://github.com/swzv/capabilities/commit/fe09c5b)

[Compare v0.16.3 to v0.16.4](https://github.com/swzv/capabilities/compare/v0.16.3...v0.16.4)
