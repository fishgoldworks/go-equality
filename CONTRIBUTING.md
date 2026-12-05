# Contributing

Use this guide to install contributor tools, build the package and run release checks. The [test coverage map](docs/test-coverage.md) links comparison contracts to their regression suites.

The coverage badge reports executable source-line coverage measured by `npm run coverage`. Verification requires 100% lines, branches and functions and checks that the entry point and each maintained runtime module appear in the coverage report. The gate excludes experiments in `temp/` and `.tmp/` directories and all their descendants. Older-runtime consumer checks exercise compatibility without claiming those coverage measurements.

The docs badge measures the proportion of public functions and attached methods with checked reference sections: currently 100%. This library exports no public constants. The documentation generator checks the complete public API inventory, and tests execute the examples. Documentation coverage does not mean every possible behaviour or example variant is tested.

## Contributor setup

Use the primary contributor version pinned in [.nvmrc](.nvmrc). Contributing requires Node 22.18+ within Node 22, or Node 24+ (the lint toolchain does not support Node 23). CI verifies both contributor lines. The published CommonJS runtime minimum is Node 8.0.0. Install the locked development tools for linting, formatting, bundling, minification and declaration checks:

```sh
npm ci
npm run build
npm run lint
npm run format:check
```

Keep optional dependencies enabled for the import resolver. npm versions supporting `allowScripts` enforce its [install-script policy](docs/code-quality.md#dependency-install-scripts), which denies the fallback postinstall because normal installation supplies the native binding.

After installing the tools, run the unit tests or the coverage gate. The suite uses Node's built-in test runner; documentation checks also use the installed Acorn parser.

```sh
npm test
npm run coverage
```

## Standard verification

Release verification also requires an exact Node 8.0.0 executable. Select it with `--node`, replacing the example path below, or set `GO_EQUALITY_NODE8` to its path. A later Node 8 patch does not establish the declared minimum. Keep the verification command itself on a supported contributor Node version.

```sh
npm run verify -- --node /path/to/node-8.0.0
```

`npm run verify` runs the following checks:

- ESLint with no warnings and formatting checks.
- A fresh complete build and one packed release candidate, README and API-reference freshness checks, source tests with coverage, and TypeScript declaration tests.
- The public test suite against both bundles through CommonJS, global, and AMD loaders.
- The same installed tarball on the declared Node 8.0.0 CommonJS minimum and modern Node, including root and function subpath imports, public behaviour, default and named ES module imports where supported, compiled TypeScript consumers, and both exported browser bundles.
- Build-failure recovery, release regressions (`test:release`), development-tool regressions (`test:tooling`), loader checks, and comparisons under a limited V8 heap.

`scripts/test.js` runs the ordinary source suite. Build and tooling regressions have separate suites under `test/`. Documentation generation and example-processing regressions live in `test/docs/`. The `test/release/` suite verifies release commands with synthetic candidates and injected failures, including packing, candidate reuse and browser report-path protection. The `test/package/` directory contains installed-package documentation checks and consumer fixtures. The executable documentation examples also run with the ordinary suite so the source and bundle checks exercise the same calls. The optional-capability runner is shared by source, bundle and package tests.

## Build and documentation

`npm run build` first regenerates the README and API reference from their maintained templates, then assembles a complete consumer `package/` in a temporary directory: runtime sources, declarations, metadata, documentation and readable/minified bundles. It validates the output, then replaces the entire `package/` directory. If replacement fails, it restores the previous distribution. If restoration also fails, the error gives the retained backup path. Once the new package is active, a failure to remove the previous output still makes the command fail. The error identifies the active package and the cleanup path; remaining backup files may be incomplete, so the build does not restore them. Successful builds remove stale output. `npm run test:build` checks these cases in temporary copies.

The Acorn bundler maps readable code back to the authored CommonJS modules. Terser composes that map into the minified bundle's map. Both maps embed the original source text. The build tests trace locations through the rewritten imports, and the loader checks verify the packaged map references and embedded source.

Terser compresses the minified bundle to one line after the licence banner and shortens local variable names. Public property and function names are preserved. Rewrites that could change `document.all` comparisons or its `typeof` result are disabled. Property reads can run getters or proxy traps. Both bundles are checked against ES2017 syntax and run through the same tests, with separate consumer checks on Node 8.0.0.

Use `npm run lint:fix` and `npm run format`, then review the changes. Formatting uses single JS/TS quotes, double JSX quotes, semicolons, two spaces, and no optional trailing commas. Edit the maintained sources and regenerate the README, API reference and bundles. [Code quality](docs/code-quality.md) explains the local configuration and formatting exceptions. CI runs `verify` on Node 22 and 24; repository administrators must require those checks in branch protection.

`npm run docs` generates `README.md` and `docs/API.md` from `scripts/README.template.md`, `scripts/API.template.md`, package metadata and the public API. Maintain the overview in the README template and complete API entries in the API template. The API summary is maintained once in the API template and reused with direct reference links in the README. The generator updates current metadata and both tables of contents, and checks that every public call form has a complete reference entry or a documented alias of the same function. The summary lists each operation once and links its alternative import names to that entry. Historical release descriptions stay as written. Documentation tests execute examples in both files and check cross-document links and anchors. `npm run test:docs` checks freshness without modifying files. CI regenerates and checks both outputs. The consumer package includes both documents unchanged; package checks verify their bytes, links and examples after installation.

`npm run build -- --check` generates a comparison copy in a temporary staging directory and checks every file against the existing `package/`. The check reads the authored documents and fails on stale generated documentation. The installed-package check uses the same staging check for a retained candidate, so it can check the payload in a clean checkout.

### Executable examples and test selection

Documentation checks read standalone `js`/`javascript` fences and installed browser examples from `html` fences. Backtick or tilde fences may have three or more characters, up to three leading spaces and an info string after the language. A closing fence must use the same character with at least the opening length. Content inside another fenced block is not a nested example. This scanner is not a full Markdown parser: keep executable examples out of list/blockquote containers and raw HTML blocks.

Use `// => true`, `// => false`, or `// => throws TypeError`, `RangeError`, or `Error` after an expression statement. Legacy plain boolean/exception annotations remain accepted. Explicit `=>` annotations with unsupported results or misspellings fail rather than disappearing from the checks. To demonstrate another result type, assert a boolean property of the result or extend the checker with a tested expectation format. An annotation in a function or conditional is checked only when that code executes; the annotation count is not a statement-coverage measurement.

The runtime suite defaults to the canonical source. `EQUALITY_ENTRY` selects a module or bundle; when supplied it must be nonempty. `EQUALITY_FORMAT` selects `commonjs` (the default), `global`, or `amd`. Invalid explicit selections fail instead of switching back to the checkout or CommonJS. VM loader tests remain Node execution, not real-browser tests.

`npm test` forwards native Node test filters and reporter options. An empty ordinary test set, a filter matching no cases or a worker exiting before native test completion fails the run. Printed file-test totals do not establish callback completion. Explicit skips and TODO cases or suites remain valid. Verification requires Node's standard process isolation; `--test-isolation=none` cannot provide per-file completion evidence and is rejected. The independent child clears the inherited `NODE_TEST_CONTEXT` marker. Inherited reporter options move to equivalent CLI arguments so the silent observer does not change their destinations; unrelated environment settings, quoted preloads and the selected API and format are retained. `npm run coverage` still requires the complete suite and accepts no filters.

### Optional-capability checks

The [native capability inventory](docs/API.md#native-runtime-capabilities) owns the required/optional classification and absent behaviour. [optional-capabilities.test.js](test/optional-capabilities.test.js) runs the shared [ES2017 scenarios](test/fixtures/optional-capabilities.js) in fresh child processes. Capabilities are removed before importing code; VM global/AMD checks remove them in the receiving realm before evaluating a bundle. Deleted globals, unavailable members, independent absences, combinations and native-present controls cover comparison modes, alias identity, unboxing, native payloads, customisers, hooks and errors.

These cases are part of `npm test`, coverage, both-bundle artefact checks and installed-package tests, so `verify` and `verify:all` require them. Installed checks repeat the matrix on each selected consumer runtime, including exact Node 8.0.0. Supported ES module checks initialise Node's module loader first, then remove capabilities before loading a fresh consumer with static default and named imports. This separates the library from the loader's own requirements: Node 12's CommonJS/ES module lexer needs `Buffer` during initialisation. Each child reports its scenario and assertion count; a successful exit without assertions is a failure. Public function subpaths are loaded before the root API in fresh CommonJS and ES module consumers. Focused source imports are also checked for early dependency access.

Simulated API absence and simulated unsupported RegExp flag syntax test fallback paths, not historical engine compatibility. Actual Node consumer tests, ES2017 syntax checks and actual Chromium/Firefox/WebKit runs provide separate evidence. Modern browser results do not establish support for untested older browser releases.

## Browser verification

Real-browser regressions are separate from Node VM loader checks. Install the browser-test tooling (Python 3.10 or later) and all three browsers, then run the complete release gate:

```sh
python -m pip install -r test/browser/requirements.txt
python -m playwright install chromium firefox webkit
npm run verify:all -- --node /path/to/node-8.0.0 --destination artifacts
```

`verify:all` runs the standard gate and checks its exact tarball in Chromium, Firefox and WebKit. The browser harness uses Node and the installed development tools to instrument the packaged README examples. It routes only the exact candidate-version CDN URLs to files from that archive and blocks all other external requests. It executes the examples and the comparison suite against readable and minified bundles in separate browser contexts. Browser cases cover `document.all`, both operand orders, nested/cyclic values, collection keys/values, hook dispatch, custom override/fallback and factory reuse. A system Chrome/Chromium executable can be selected with `CHROMIUM_PATH`; an installed system Chromium is also detected when the Playwright-managed executable is absent. Missing tooling or browsers fail rather than silently skip.

The browser report path (`--output`) must be distinct from the selected tarball, its digest sidecar, the input bundles, documentation inputs, browser suite, example helpers and the browser harness itself. Equivalent paths, symlinks and hardlinks to those inputs are rejected before browser execution. `npm run test:release` includes dependency-free Python checks for this protection; they do not replace the real-browser gate.

## Release candidates

Run the pack command to prepare a candidate.

```sh
npm run pack:package -- --destination artifacts
```

Set `tarball` to the path reported by the pack command or to the path of a retained archive.

```sh
tarball='/path/to/candidate.tgz'
npm run verify:all -- --tarball "$tarball" --node /path/to/node-8.0.0
npm run test:package -- --tarball "$tarball" --node /path/to/node-8.0.0
npm run test:runtime -- --tarball "$tarball" --node /path/to/node-16.0.0
npm run test:browser -- --tarball "$tarball" --browser all
```

`pack:package` builds fresh complete output, packs the generated `package/` directory, and reports the tarball path and SHA-256 digest. It writes the digest beside the archive as `.tgz.sha256`. It overrides inherited npm dry-run settings and requires a new archive from a unique staging directory. If replacing the previous archive and digest fails, it restores both files. If restoration also fails, the error identifies the retained recovery directory. A staging cleanup failure also makes the command fail. Packing alone does not run the full release gate. Without `--destination`, packing and verification retain their candidate in a unique directory under the operating system's temporary directory. Use the ignored `artifacts/` directory for intentional release artefacts; keep disposable output outside the checkout.

Keep packing destinations outside `package/`, which the build replaces. Packing rejects direct paths and filesystem aliases into that directory before building. New descendants of valid external directories are supported. Broken or otherwise unresolvable aliases fail before any build or output mutation. Supplied archives still use the read-only staging check, including when stored under `package/`.

Before replacing a retained candidate, packing decompresses the fresh archive and checks its tar headers, complete entries, safe paths, package identity and file names/sizes against npm's report. Corrupt gzip, malformed tar and inconsistent reports fail with the previous archive and checksum preserved. A digest alone does not establish archive validity.

`verify` and `verify:all` consume the supplied archive as-is. They compare its installed files byte for byte with a fresh staging build and fail if the payload differs. Record the checkout revision and relevant working-tree changes separately from the archive digest. `test:types`, `test:artifacts`, `test:package`, `test:runtime`, `test:memory` and `test:browser` also accept a supplied archive and reject a missing file.

`test:package` installs the archive into a clean temporary consumer. It checks the inventory, metadata, documentation, distributed formats and installed behaviour. `test:runtime` is a focused check of installed behaviour, root and subpath identity, optional capabilities and emitted TypeScript consumers. Both run on modern Node and add the selected consumer when given `--node`. Node 16.0.0 also exercises native ES module imports and emitted TypeScript ES modules. For a checkout-only browser diagnostic, use `npm run test:browser -- --bundle-dir package/dist`.

CI builds and packs on Node 22.18.0 to verify the documented contributor minimum, then repeats the complete standard gate with the primary version from `.nvmrc` using that archive. The other contributor jobs also read `.nvmrc`. CI passes the same candidate and digest to the [consumer runtime matrix](.github/workflows/ci.yml) and the Chromium, Firefox and WebKit jobs. The consumer matrix includes the CommonJS minimum and native ES module version boundaries.

Test output identifies the archive, runtime and browser versions that actually ran. The development root is private; its `prepack` and `prepublishOnly` hooks reject ordinary root packing/publication and direct contributors to `pack:package`. The generated package contains no contributor hooks or development dependencies. Once release is authorised, publish the exact verified tarball.

Temporary consumers are removed after checks, including when a check fails. If removal also fails, the command reports both the original error and cleanup errors, and still attempts the remaining cleanup. A cleanup failure makes the command fail even when its checks passed. `test:tooling` injects these failures without installing packages or removing real directories.

For local consumers, install the tarball or link the built `package/` directory. The repository root and Git checkout are not consumer packages. Run `npm run build` before standalone `test:types`, `test:artifacts` and `test:loaders`; `verify` owns that prerequisite, and supplied-tarball verification works without local `package/` output.

## Library-specific verification

- Acorn checks the bundler's supported syntax and parses executable documentation examples. The build uses the source-map generator already locked through Terser as a direct development dependency. The build, documentation and installed-package suites protect the syntax floor, source maps and checked example results.
- Python Playwright runs the existing three-engine browser matrix on the exact archive. The release suite checks report-path protection, and the browser suite checks the local candidate routing and both browser bundles. CI uses Ubuntu 24.04 for the pinned browser tooling.
- The [code-quality guide](docs/code-quality.md) explains the import and focused-test lint rules. Those rules catch unresolved or mis-cased imports and accidentally selected tests before release.
- Native Node coverage enforces the documented line, branch and function thresholds. The distinct loader, heap and stress checks cover entry environments, bounded-memory behaviour and larger graph samples. Use the [test coverage map](docs/test-coverage.md) to see which checks are required gates and which are diagnostics.

## Benchmarks and memory

`npm run benchmark` warms up the code before measuring local timings. It has no pass/fail speed threshold. Workloads include primitive values and identical references, application objects, arrays, deep and cyclic graphs, native and structural collections, and binary data. For paired before/after measurements, point it at an extracted previous package:

```sh
node --expose-gc scripts/benchmark.js --baseline ../go-equality-baseline --output comparison.json
node scripts/benchmark-memory.js --baseline ../go-equality-baseline --output memory.json
npm run test:memory
npm run test:loaders
npm run benchmark:custom
npm run test:stress
node scripts/stress.js --seeds 15000 --baseline ../go-equality-baseline
node scripts/audit-matching.js default matching-default.json
node scripts/audit-matching.js strict matching-strict.json
node scripts/audit-matching.js loose matching-loose.json
```

Input fixtures and assertions are outside the timed loops. Both versions warm up; sample order alternates between baseline-first and optimised-first. Results record individual samples, Node/V8/CPU details, and optional explicit garbage collection between samples. Measurements are local observations, not universal speed guarantees. A baseline can be an explicit module file or a directory resolved through its declared package entry or index fallback. It must support the comparison contract exercised by the selected workloads. `npm run test:tooling` checks these inputs, filename collisions and failure propagation; unexpected worker failures cause a nonzero exit rather than a successful measurement report.

Benchmark and matching-audit reports must not overwrite the compared entry files, their package metadata, or CommonJS and ES modules loaded by the tools and their memory workers. Equivalent paths, symlinks and hardlinks to those inputs are rejected. Existing separate reports can still be replaced. File tracking starts before comparators are loaded, and workers return their loaded files and package metadata before the parent writes a report. Metadata protection includes `package.json` files in parent folders, package lookup locations and targets of matching import aliases. The guard records these paths without changing Node’s chosen module or parsing unused package manifests. This is an accidental-overwrite guard, not protection against concurrent filesystem changes. Optional report paths are positional for the custom benchmark (`npm run benchmark:custom -- /path/to/custom.json`) and matching audit (`node scripts/audit-matching.js default /path/to/matching.json`).

File-symlink regression cases run wherever the filesystem permits them. On Windows without Developer Mode or symlink privileges, those cases report an explicit skip; direct-path and hardlink cases still run. Linux CI requires the symlink cases to pass.

A `--filter` that selects no cases is an error rather than a successful empty report. The custom benchmark checks each fixture/variant result is exactly `true` before calibration; a truthy value such as `1` is not a valid comparison result. The timing loops still include result consumption and loop overhead. The legacy `optimized` field in paired timing reports names the current implementation; the label itself does not establish an optimisation. A ratio below one means the current median is slower for that measurement.

`npm run test:stress` checks generated cyclic graphs against an independent reference implementation. The optional `--baseline` flag compares against a supplied prior package instead. Benchmarks and stress tools are available in the source repository. They are not included in the npm package.

The engine uses native collection lookups where they prove a complete match, reuses temporary matching storage, and compares aligned byte blocks when possible. It does not mutate inputs or cache equality results between calls. [Engine design](docs/design.md) explains these optimisations and their constraints.

Collection matching releases completed leaf comparisons and stores rejected candidates compactly. Unresolved cyclic comparisons remain available until their dependencies are resolved. Ambiguous collections can still need substantial time and memory, including storage that grows with the square of the collection size.

`npm run benchmark:memory` measures each comparison in a fresh process. It records peak resident set size (RSS, the process memory held in RAM) and the change in heap use after the call. These include process overhead and do not isolate peak memory used by the comparator.

`npm run test:memory` checks results with a 64 MiB V8 old-space limit and a 4 MiB semi-space limit. These limit parts of the JavaScript heap, not total process memory. Release verification passes its exact tarball to this check; use `npm run test:memory -- --tarball /path/to/candidate.tgz` to check a retained candidate. Without `--tarball`, this command is a checkout diagnostic. `npm run test:types` checks declarations with pinned TypeScript 5.8.3, including `strict`, `exactOptionalPropertyTypes` and `skipLibCheck: false`. Compile-only and emitted consumers use only the ES2017 library definitions, with automatic `@types` inclusion disabled. This checks that declarations work without browser or contributor globals. Both checks are included in `verify` and CI.

The suite tests the public API, known regressions, all 512 possible match patterns between two groups of three values, and generated cyclic graphs checked against an independent reference implementation. It also compares acyclic results with Node's deep comparator where both libraries use the same rules. These tests cover representative inputs and edge cases; coverage percentages do not prove correctness for every value or callback.

See the [test coverage map](docs/test-coverage.md) for links from public contracts to their tests.

## Consumer TypeScript compatibility

The consumer minimum is TypeScript 3.0 (verified with 3.0.3). Function subpaths include callable CommonJS declarations, default/named ES module declarations and physical fallback files for older resolution. The [README TypeScript section](README.md#typescript) explains which import forms each resolver supports; legacy CommonJS and ES module fixtures check their compatible forms. Installed-only fixtures ending in `.txt` are copied to real TypeScript or ES module filenames by the consumer checks; they resolve against the installed package, not checkout aliases. Keep the pinned development compiler for builds and the complete modern module checks. `node scripts/test-types-compat.js --compiler /path/to/typescript/lib/tsc.js --package /path/to/built-or-installed-package` reuses the existing inference and rejected-call fixtures with strict declaration checking. Older compilers use `.ts` fixture copies and equivalent type-import syntax; the runner independently requires every negative assertion to produce a diagnostic. Pre-4.9 compilers use a generic identity constraint for `satisfies` fixtures, preserving the inferred result and contextual parameter types. Modern NodeNext, Bundler, emitted consumers and option-specific controls remain in `npm run test:types`. The TypeScript CI job downloads the same release candidate used by the runtime and browser jobs, verifies its digest, and tests its installed declarations with the contributor compiler and at the legacy, Node16/NodeNext and Bundler compiler minimums.

Local experimentation directories named `temp` or `.tmp` are reserved at every depth. Git, formatting, linting and coverage exclude them; the runtime test runner selects only maintained top-level test files, and the build copies only its explicit consumer inputs. Keep maintained fixtures and verification checkouts outside these directories and their descendants. Release cleanup preserves local experiments.

## Readability formatting

`npm run format` runs local Prettier, then the complete ESLint configuration with automatic fixes limited to JSDoc separators and statement padding, and finishes with a read-only Prettier check. Remaining lint errors or warnings fail the command. Use `npm run lint:fix` for broader fixes and review their changes separately.

The exact development pins `eslint-plugin-jsdoc` and `@stylistic/eslint-plugin` enforce a blank line before documented units, including single-line and multiline JSDoc after a trailing comment, and separate declaration groups, completed blocks and final returns. Related declarations and assertions can remain compact. These mechanical rules do not decide every logical grouping or remove every existing gap after documentation. Preserve compiler, lint, coverage and preprocessor directives beside their targets.

The [readability checks](test/tooling/readability.test.mjs) also require a blank line between adjacent native test cases and suites, including the reviewed `check()` helpers. This bounded syntax check recognises the declaration forms used here; it does not replace review of logical steps within a test.

The physical fixture projects in `test/tooling/readability.test.mjs` exercise the real language configuration, formatting CLI, exclusions and two-cycle stability through the normal tooling and verification gates. The externally owned canonical README checker remains byte-identical: only its two spacing rules and Prettier formatting are excluded; its correctness checks remain active. Generated output and local experiments retain their existing exclusions. Revisit this narrow exception when updating the shared checker.

The guard protects selected ESLint fixes on Prettier-normalised input. A fix that would change a `node:coverage`, `c8` or `v8` ignore-next span's physical lines remains an error for manual reconciliation. Prettier's existing reflow can itself change counted spans; reconcile the counts and layout, or use an appropriate formatter-ignore arrangement, then rerun actual coverage. This guard does not establish preservation across every whole-format input.
