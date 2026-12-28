# Release

Releases are tags, not npm packages. `v0.0.0-beta.5` is a beta release for OpenCode 2.6.7:

```sh
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.0-beta.5
```

The tag installs the committed `dist/index.js`, so an install runs no build step.

## Cutting a release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. The workflow checks that the tag is on
`master` and names `package.json`'s version, runs `plugin-kit check` against the committed `dist/` without rebuilding
it, packs the tarball with the conformance report and bare-name `SHA256SUMS`, checks the files against the sums, and
creates the non-draft GitHub Release. Nothing is published to npm.

## The version line

Tags use `v<version>` matching `package.json`. Releases are cut from a clean, green `master`.
