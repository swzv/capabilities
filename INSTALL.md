# Install Capabilities

Use Node.js 22.18 or later. Install `@swzv/capabilities` globally in the environment where your agent runs shell commands, then verify `capable --help` from outside the checkout.

## From npm

Once your chosen version is available on npm, install it with:

```sh
npm install --global "@swzv/capabilities"
capable --help
```

## From a GitHub release

Download the `swzv-capabilities-VERSION.tgz` asset for the version you chose and install the local file.

```sh
gh release download v0.17.1 --repo swzv/capabilities --pattern swzv-capabilities-0.17.1.tgz
npm install --global ./swzv-capabilities-0.17.1.tgz
capable --help
```

Use the source instructions when the selected tag has no release asset yet. [GitHub releases](https://github.com/swzv/capabilities/releases)

## From source

```sh
git clone https://github.com/swzv/capabilities.git
cd capabilities
npm ci
npm run build
npm link
capable --help
```

`npm link` installs a global link to this checkout. Keep the checkout available so the link continues to work.

See [agent integration](INTEGRATIONS.md) for Codex and Claude Code, or use the [JSON shell interface](JSON.md) from another host.
