# Connect Capabilities to an agent

Install `capable` on the same machine or in the same environment where your agent can run shell commands. Start the session in the project whose capabilities you want to use. [CLI installation](INSTALL.md)

## Codex

```sh
codex plugin marketplace add swzv/capabilities
codex plugin add capabilities@capabilities-tools
```

If your Codex client exposes plugin installation in the desktop Plugins Directory, select **Capabilities** from the `capabilities-tools` source there. Start a new session and ask it to list the project capabilities. [Codex plugin packaging](https://developers.openai.com/plugins/build/plugins)

## Claude Code

Run these commands inside Claude Code, then start a new session.

```text
/plugin marketplace add swzv/capabilities
/plugin install capabilities@capabilities-tools
```

Use `claude --plugin-dir ./plugins/capabilities` for a local session from this checkout. [Claude Code plugin marketplaces](https://code.claude.com/docs/en/plugins/create-marketplace)

## Other agents and embedding hosts

Use [the JSON shell interface](JSON.md) for discovery, plans, invocations, and hooks. For live executable plugins, wire the JSON handler to your own runtime and register each external handler in the host. [In-process host integration](ADAPTERS.md)
