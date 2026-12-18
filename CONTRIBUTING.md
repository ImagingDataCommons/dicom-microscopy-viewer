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

## Local development with Slim

To test DMV changes inside [Slim](https://github.com/ImagingDataCommons/slim) without publishing to npm:

1. In this repository: `pnpm link --global` and `pnpm run webpack:dynamic-import:watch`
2. In Slim: `pnpm link dicom-microscopy-viewer` and `pnpm run start`

See Slim's README section *Linking Slim to a Local dicom-microscopy-viewer Library* for details and troubleshooting. Do not add `link:` entries to `package.json` — the `pnpm link` commands are sufficient.

## Pull requests

Fill in the pull request template (`.github/pull_request_template.md`): Context, Changes, Testing and the checklist. When a checklist item does not apply, check it and add a note after it. Use a semantic-release style title (for example `fix(viewer): …`, `feat(api): …`), since it becomes the squash commit title. Open the pull request as a draft until it is ready for review.

Two checks run on every pull request:

- **PR description** fails while the title is not in semantic-release style, a required section is missing or empty, or a checklist item is unchecked. It skips drafts, reverts and pull requests of bots, and runs again when the description is edited.
- **No AI attribution** fails on AI tool credits (see below).

### AI tools

AI tools are welcome. You own the change like any other: review it, test it and be able to explain it. Don't add tool credits to commits or pull requests: no "Generated with …" footers, no co-author trailers for AI tools, no commits authored by AI agents and no links to AI tool sessions. An `Assisted-by:` trailer is allowed but not expected.

- The `commit-msg` hook rejects such commit messages locally, and the "No AI attribution" check fails pull requests that contain them. GitHub's own `Co-authored-by: Copilot` trailer, added when a Copilot review suggestion is committed on GitHub, is allowed.
- To fix a pull request, edit its title or description on GitHub, or reword the commits (`git rebase -i`) and push with `--force-with-lease`. For commits authored by an AI agent, use `git commit --amend --reset-author`.
- Claude Code reads `.claude/settings.json`, which turns its attribution off. Cursor reads `.cursor/rules/pull-requests.mdc`.
