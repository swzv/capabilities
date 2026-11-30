# Capability Catalog

A Capability Catalog is a versioned JSON index alongside a directory of portable capability manifests. Each publisher controls their own catalog URL. Hosts can browse any catalog they choose and install a release by exact ID, version, and SHA-256 digest.

## Publish your catalog

Copy [the starter catalog](examples/catalog) into `docs/catalog` in your GitHub repository. Add any valid [capability manifest](SPEC.md) to it through the CLI, then rebuild the index.

```sh
capable registry add ./docs/catalog ./my-skill.json
capable catalog build ./docs/catalog "My Capability Catalog"
capable catalog verify ./docs/catalog/catalog.json
```

Commit the directory, including its `.gitattributes`. The `cap-*.json -text` rule preserves the exact bytes Git stores for release files so line-ending conversion cannot change their digests.

In GitHub's repository settings, open **Pages**, choose **Deploy from a branch**, and select your publishing branch and `/docs`. Your catalog index will be at `https://OWNER.github.io/REPO/catalog/catalog.json`. You can also use the raw file URL from a public GitHub repository. [GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Keep released manifest files unchanged once published. To update one, bump its version, add the new manifest, and rebuild the index.

## Browse and install

```sh
capable catalog list "https://OWNER.github.io/REPO/catalog/catalog.json"
capable catalog search "https://OWNER.github.io/REPO/catalog/catalog.json" "review skill"
capable catalog verify "https://OWNER.github.io/REPO/catalog/catalog.json"
capable catalog install project "https://OWNER.github.io/REPO/catalog/catalog.json" review-notes 1.0.0 YOUR_SHA256
```

Copy the digest from the release you intend to install. Use `global` for your global scope, or use a local path to `catalog.json` to try the same commands before publishing. A digest identifies particular bytes. Choose catalog publishers you trust.

Search matches all query words case-insensitively across release IDs, kinds, and descriptions using the catalog index.

Catalog installs add the declaration to the capability store. A tool or callable agent still needs a handler registered through its host. Authors can set `homepage` in the manifest to link to the external plugin's source or installation guide.

## Format 1

| Index field | Value |
| --- | --- |
| `format` | The number `1` |
| `name` | A nonblank display name up to 120 characters |
| `releases` | An array of release records with unique `id` and `version` pairs |

A release record contains `id`, `version`, `kind`, `description`, and a lowercase hexadecimal SHA-256 `digest`. It can also contain an HTTPS `homepage`. The corresponding file is `cap-<id>@<version>.json` next to the index. The digest covers the manifest's exact UTF-8 bytes. Browsing reads only the index. Installation validates the downloaded declaration against the selected record and the caller's digest.

Catalog indexes can be up to 1 MiB and manifest files can be up to 256 KiB. Serve hosted catalogs over HTTPS. HTTP loopback URLs are supported for local testing. Verification reads every release referenced by the index and leaves installed capabilities untouched.
