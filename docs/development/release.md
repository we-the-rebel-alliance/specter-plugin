# Release

Releases are tags, not npm packages. A consumer pins the tag:

```sh
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.4
```

The tag installs the committed `dist/index.js`, so an install runs no build step.

## Cutting a release

`npx plugin-kit release <version>` on a clean, level `master` does the mechanical part: it runs the checks, confirms that
`package.json` and `CHANGELOG.md` already carry the release, and makes the one annotated tag. The version and the
`CHANGELOG.md` section are prepared in a pull request first; the tool never writes them. The owner pushes the tag after
`master`'s CI passed. The release workflow calls the organisation's reusable plugin release, which:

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
