# Contributing

Thanks for helping improve antigravity-add-model. Bug reports, fixes, provider presets, documentation and tests are all welcome.

## Before you start

- **Bugs:** open an issue with the [bug report form](https://github.com/vahapogut/antigravity-add-model/issues/new?template=bug_report.yml), or send a fix directly if it is small.
- **Features and behavior changes:** open an issue first, so we can agree on the approach before you write code. Large changes are easier to review as several small PRs.
- **Security problems:** don't open a public issue. Follow the [security policy](SECURITY.md).

Draft pull requests are fine when you want early feedback.

## Scope

The addon works through its local proxy, its own settings UI (appended to the vendor preload) and a few validated install hooks. Changes that stay inside those boundaries are much easier to accept.

We don't accept changes that:

- rewrite or patch Antigravity's own renderer code, its React components or internals, or its quota checks;
- add vendor bundles or binaries, credentials, personal configuration, or logs that contain tokens or account data.

If an Antigravity limitation can only be solved inside its own code, open an issue to discuss it first.

## Setup

You need Git and Node.js 22.13 or newer.

```sh
git clone https://github.com/vahapogut/antigravity-add-model.git
cd antigravity-add-model
npm ci --ignore-scripts
npm run build
```

The desktop addon is TypeScript in `src/`, compiled to the tracked `dist/` directory. The optional gateway has its own package in `gateway/`; see [Development and contributing](README.md#development-and-contributing) for its commands.

## Making a change

- **Tests:** add or update tests in `src/__tests__/` for every behavior change. Tests must never read or write real user directories (such as `~/.gemini` or the app's data folder). Use temporary directories and fixtures.
- **Build output:** run `npm run build` and commit the regenerated `dist/` files with your change. CI fails when `dist/` does not match the build.
- **New deployed module:** if you add a file under `src/` that the desktop addon loads, add its `.js` name to `REQUIRED_BUILD_FILES` in `scripts/deploy.mjs`.
- **New `require` in `src/proxy.ts`:** the proxy tests load it through a fixed dependency map, so register the module in each proxy test harness (search `src/__tests__` for `'./addonSettings'` to find them).
- **Formatting:** format the files you change with Prettier (`npx prettier --write <file>`). Not every file in the tree is formatted yet, so please leave unrelated files alone.
- **Changelog:** add a short `### Unreleased — <title>` section at the top of [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
- **Docs:** update `README.md` or the relevant page in `docs/` when behavior or settings change.

Before you open the PR, run:

```sh
npm run build
npm test
npm run lint
```

`npm run lint` must report 0 errors; existing warnings are fine.

## Pull requests

- Describe what changed and why, and link the issue (`Fixes #123`).
- Say how you tested it: which Antigravity edition (standalone app, IDE or VS Code extension), version and OS, and which provider or API format. Say so if you could only run the automated tests.
- Use clear commit messages. The history uses prefixes like `feat:`, `fix:`, `docs:` and `chore:`.
- Don't add `Co-Authored-By` trailers for AI assistants. GitHub would list them as contributors. You can use such tools, but you remain the author of the change.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
