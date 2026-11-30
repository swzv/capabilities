# Install Capabilities

Use Node.js 22.18 or later. The package is named `tink-capabilities` and exposes the `capable` command.

## From source

```sh
git clone https://github.com/swzv/capabilities.git
cd capabilities
npm ci
npm run build
npm link
capable --help
```

Run `npm link` from the checkout to put the CLI on your npm binary path. For a checkout-only build, use `node dist/cli.js --help`.

## From a GitHub release

Download the `tink-capabilities-VERSION.tgz` asset for the version you chose and install the local file.

```sh
gh release download v0.17.0 --repo swzv/capabilities --pattern tink-capabilities-0.17.0.tgz
npm install --global ./tink-capabilities-0.17.0.tgz
capable --help
```

Use the source instructions when the selected tag has no release asset yet. [GitHub releases](https://github.com/swzv/capabilities/releases)

See [agent integration](INTEGRATIONS.md) for Codex and Claude Code, or use the [JSON shell interface](JSON.md) from another host.
