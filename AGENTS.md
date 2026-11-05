# Repository instructions

## Read first

Read the [development guide](CONTRIBUTING.md) for contributor and release procedures and [code quality and tooling](docs/code-quality.md) for the local lint configuration, supported contributor tools and deliberate exceptions.

## Shared workflow

In the shared Projects workspace, use `Instructions/library-review.md` for library reviews and `Instructions/library-release.md` for release preparation. Follow the applicable engineering and agent task execution standards in `Libs/engineering-playbook`.

Start each commit subject with a capitalised imperative verb, such as `Update API examples`.

## Local constraints

- Edit `scripts/README.template.md` and `scripts/API.template.md`, then run `npm run docs` instead of editing generated `README.md` or `docs/API.md`; rebuild the complete `package/` directory from source.
- Preserve intentional equality semantics and negative declaration fixtures.

## Validation

- Run `npm run verify` for changes to JavaScript, declarations, tooling or package metadata; include real-browser checks when browser behaviour or generated bundles change.
- Fix required checks or report a concrete blocker; do not relax them merely to pass.

## Completion requirements

- Commit validated meaningful units separately and preserve unrelated work.
