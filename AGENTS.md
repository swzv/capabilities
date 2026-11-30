# Working with Capabilities

- Run `npm ci`, then `npm test` and `npm run test:package` before changing published behavior.
- For installation instructions or wiring an agent, read [INSTALL.md](INSTALL.md) and [INTEGRATIONS.md](INTEGRATIONS.md). Both agent plugins share [one shell skill](plugins/capabilities/skills/capabilities/SKILL.md).
- For JSON changes, preserve version 1 request and response behavior documented in [JSON.md](JSON.md). For bridge lifecycle changes, read [ADAPTERS.md](ADAPTERS.md) and retain in-flight leases until handlers settle.
- Keep executable tools and credentials in the integrating host. Use plan digests to identify required approvals. Keep approval files under the launcher's control.
- For releases, follow [RELEASING.md](RELEASING.md).
