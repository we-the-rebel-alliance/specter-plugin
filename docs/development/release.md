# Release

Releases are tags, not npm packages. A consumer pins the tag:

```sh
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.7
```

The tag installs the committed `dist/index.js`, so an install runs no build step.

## Cutting a release

`npx plugin-kit release <version>` on a clean, level `master` does the mechanical part: it runs the checks, writes the
`CHANGELOG.md` section, sets the version in `package.json` and `package-lock.json`, and makes one commit and one tag.
The owner pushes them after `master`'s CI passed. The release workflow calls the organisation's reusable plugin
release at `df619fa03ec7fcd69cf0c415170edc204c6418b9`, which:

1. checks that the tag is on `master` and names the package's version;
2. runs `plugin-kit check` against the committed `dist/`, without rebuilding or changing it;
3. writes the conformance report and packs the tarball;
4. writes `SHA256SUMS`, each sum naming its file by bare name, and checks the files against it, so `sha256sum -c`
   passes in the folder a person downloads;
5. creates the non-draft GitHub Release with the tarball, `conformance.json` and `SHA256SUMS`.

Only the owner decides a release; an agent never pushes a tag on its own.

## The version line

Versions follow semantic versioning, and only the latest release is supported. Releases are cut by the maintainer, never
by an agent, from a clean, level `master`.
