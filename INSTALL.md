# Install Capabilities

Use Node.js 22.18 or later. For agent setup, install `@swzv/capabilities` globally from the public npm registry in the environment where your agent runs shell commands.

## From npm

```sh
npm install --global "@swzv/capabilities" --registry=https://registry.npmjs.org
capable --help
```

Run `capable --help` from outside the project checkout to verify the global install. Then follow the [agent setup guide](INTEGRATIONS.md) for Codex, Claude Code, or another agent.

## From a GitHub release

Download the `swzv-capabilities-VERSION.tgz` asset for the version you chose and install the local file.

```sh
gh release download v0.17.1 --repo swzv/capabilities --pattern swzv-capabilities-0.17.1.tgz
npm install --global ./swzv-capabilities-0.17.1.tgz
capable --help
```

Use the source instructions when the selected tag has no release asset yet. [GitHub releases](https://github.com/swzv/capabilities/releases)

## From source for development

```sh
git clone https://github.com/swzv/capabilities.git
cd capabilities
npm ci
npm run build
npm link
capable --help
```

`npm link` installs a global link to this checkout. Keep the checkout available so the link continues to work.
