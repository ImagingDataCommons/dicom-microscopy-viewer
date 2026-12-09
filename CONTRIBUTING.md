# Contributing to DICOM Microscopy Viewer

## Design considerations and implementation details

The library is intended to provide a lightweight and standard-compliant viewer for microscopy images in DICOM format.

The viewer relies on [Openlayers](http://openlayers.org/) for rendering pyramid images and dynamically retrieves pyramid tiles (image frames) via [DICOMweb WADO-RS](https://www.dicomstandard.org/dicomweb/retrieve-wado-rs-and-wado-uri/) using [dicomweb-client](https://github.com/dcmjs-org/dicomweb-client).
However, the viewer API fully abstracts the underlying rendering library and doesn't expose the lower level Openlayers API directly, such that another rendering library could in principle be used in the future if this would be of advantage.

A central design choice was to not expose any Openlayers objects or functions via the public API, but always provide an abstraction layer.
Any functions or methods that receive arguments with Openlayers types as input or return values with Openlayers types as output shall be kept private and shall not be exposed at the package level, i.e., not exported in the main `dicom-microscopy-viewer.js` file.
Private functions shall be named with a leading underscore (e.g., `_myPrivateFunction`) and include the [@private JSDoc tag](https://jsdoc.app/tags-private.html) in their docstrings.

## Coding style

The library is implemented in JavaScript using the [6th Edition of the ECMAScript Language Specification (ES6)](https://262.ecma-international.org/6.0/) or later.
Source code is linted and formatted using [Biome](https://biomejs.dev/). Semicolons are not used at the end of statements (Biome uses `asNeeded`).

Use the following commands to check and fix style:

    $ pnpm run lint        # check for issues
    $ pnpm run lint:fix    # auto-fix issues
    $ pnpm run fmt         # format code

Explanatory comments (not only API docstrings) use JSDoc-style block comments (`/** … */`), not `//` line comments. Keep `//` only for tooling directives (`eslint-disable`, `biome-ignore`), temporarily commented-out code, and shebang lines.

Docstrings are written in [JSDoc](https://jsdoc.app/) format:

```js
/**
 * Check values.
 *
 * @param options - Options
 * @param {string} options.foo - One option
 * @param {number} options.bar - Another option
 * @returns {boolean} The return value
 */
const checkValues = (options) => {}
```

Each function or method docstring shall include the [@param tag](https://jsdoc.app/tags-param.html) and [@returns tag](https://jsdoc.app/tags-returns.html) and they shall specify the type of parameters and return values, respectively.

## Releases

semantic-release publishes the package to npm after the tests pass on `master`.
Do not bump the version or create a GitHub release by hand.

Pull requests are merged with squash, so the squash commit title decides the release.
Check the title in the squash-merge dialog before each merge, and edit it if necessary:

| Squash commit title | Release |
| --- | --- |
| `fix: ...`, `perf: ...` | patch (`0.52.0` → `0.52.1`) |
| `feat: ...` | minor (`0.52.0` → `0.53.0`) |
| any type with a `BREAKING CHANGE:` footer | minor, while the version is `0.x` |
| `chore:`, `ci:`, `docs:`, `build:`, `test:`, `refactor:`, `style:` | none |

- Use a `BREAKING CHANGE: <description>` footer for a breaking change. A title with `!` (for example `feat!: ...`) does not match the Angular preset: it makes no release, and semantic-release gives no error.
- Dependabot uses `fix(deps)` for runtime dependencies (patch release) and `chore(deps-dev)` for dev dependencies (no release). Change a lockfile-only update to `chore(deps): ...` if it must not make a release.

## Local development with Slim

To test DMV changes inside [Slim](https://github.com/ImagingDataCommons/slim) without publishing to npm:

1. In this repository: `pnpm link --global` and `pnpm run webpack:dynamic-import:watch`
2. In Slim: `pnpm link dicom-microscopy-viewer` and `pnpm run start`

See Slim's README section *Linking Slim to a Local dicom-microscopy-viewer Library* for details and troubleshooting. Do not add `link:` entries to `package.json` — the `pnpm link` commands are sufficient.
