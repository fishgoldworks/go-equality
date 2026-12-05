# Go Equality

**Check whether two JavaScript values are equal.**

[![Source line coverage](https://img.shields.io/badge/coverage-100%25-brightgreen.svg)](#development)
[![Documentation](https://img.shields.io/badge/docs-100%25-brightgreen.svg)](docs/API.md)

- **Version:** [{{VERSION}}](CHANGELOG.md)
- **Licence:** [{{LICENSE}}](LICENSE.md)

Use [`isEqual(value, other)`](docs/API.md#isequalvalue-other) to compare primitives and the nested contents of arrays and supported objects. Separate instances can compare equal even when they do not share a reference. Choose [`isEqual.strict()`](docs/API.md#isequalstrictvalue-other) or [`isEqual.loose()`](docs/API.md#isequalloosevalue-other) to control how type differences are handled.

For values that need their own comparison rules, use [`isEqual.custom()`](docs/API.md#isequalcustomvalue-other-customizer-options) for an individual comparison or [`isEqual.create()`](docs/API.md#isequalcreatecustomizer-options) to create a reusable comparison function. Your callback handles those values while the library compares the surrounding structure.

Circular references, `Date`, `RegExp`, `Map`, `Set`, typed arrays and binary buffers are supported. See [supported types](#supported-types) for their comparison rules and limitations.

No runtime dependencies. TypeScript declarations included.

**[View full API documentation](docs/API.md)**

## Contents

{{TOC}}

## Installation

Using npm:

```sh
npm install go-equality
```

Using Yarn:

```sh
yarn add go-equality
```

### Runtime support

<!-- prettier-ignore -->
| Environment | Requirement |
| --- | --- |
| CommonJS | Node.js {{NODE_MIN_VERSION}} or later for the package root and function subpaths. |
| ES modules | Node.js 14.13.0 or later, or Node.js 12.x from 12.20.0, for native default and named imports through CommonJS interoperability. |
| Browser | ES2017 syntax plus `Map`, `Set`, `Symbol`, `Reflect.ownKeys` and `Reflect.apply`. |

- **Optional features.** BigInt, BigInt typed arrays, `SharedArrayBuffer` and newer regular-expression flags depend on the runtime. The package still loads and compares unrelated values when those features are unavailable. See [native capabilities](docs/API.md#native-runtime-capabilities) for the comparison rules.
- **Browser modules.** The [UMD bundles](#browser) are the package's standalone browser builds.
- **Node VM and sandbox.** For host `Buffer` values passed into a Node VM or sandbox, follow the [Buffer setup requirements](docs/API.md#instance-equality-hooks) before loading the library.
- **Polyfills.** The package installs no global polyfills.

See [Development](#development) for contributor requirements.

## Usage

### ES modules

<!-- prettier-ignore -->
```javascript
import { isEqual } from 'go-equality';

isEqual({ items: [1] }, { items: [1] });   // => true
isEqual({ items: [1] }, { items: [2] });   // => false

isEqual(1, '1');         // => false
isEqual.strict(1, '1');  // => false
isEqual.loose(1, '1');   // => true
```

### CommonJS

<!-- prettier-ignore -->
```javascript
const { isEqual } = require('go-equality');

isEqual({ items: [1] }, { items: [1] });   // => true
isEqual({ items: [1] }, { items: [2] });   // => false

isEqual(1, '1');         // => false
isEqual.strict(1, '1');  // => false
isEqual.loose(1, '1');   // => true
```

### Function subpaths

<!-- prettier-ignore -->
```javascript
import isEqual from 'go-equality/isEqual';
import { isStrictEqual } from 'go-equality/isStrictEqual';
import { isLooseEqual } from 'go-equality/isLooseEqual';

isEqual({ id: 1 }, { id: 1 });   // => true
isStrictEqual(1, '1');           // => false
isLooseEqual(1, '1');            // => true
```

These paths support default and named ES module imports. In CommonJS, `require('go-equality/isEqual')` returns the function directly.

Root and subpath imports refer to the same functions, including [`isEqual`](docs/API.md#isequalvalue-other)'s attached methods. See [TypeScript](#typescript) for module-resolution requirements.

Internal `src/` paths remain private.

### Browser

- [Minified bundle](https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-equality.min.js)
- [Readable bundle](https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-equality.js)

Both bundles expose [`goEquality`](docs/API.md#api-summary) when loaded with a script tag.

<!-- prettier-ignore -->
```html
<script src="https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-equality.min.js"></script>
<script>
  const { isEqual } = goEquality;

  isEqual({ items: [1] }, { items: [1] });   // => true
  isEqual({ items: [1] }, { items: [2] });   // => false

  isEqual(1, '1');         // => false
  isEqual.strict(1, '1');  // => false
  isEqual.loose(1, '1');   // => true
</script>
```

Both bundles support CommonJS and AMD loaders and include source maps and licence notices.

## Common tasks

<!-- prettier-ignore -->
| Task | API |
| --- | --- |
| [Compare settings from different sources](#compare-settings-from-different-sources) | [`isEqual()`](docs/API.md#isequalvalue-other), [`isEqual.loose()`](docs/API.md#isequalloosevalue-other) |
| [Compare text without regard to case](#compare-text-without-regard-to-case) | [`isEqual.custom()`](docs/API.md#isequalcustomvalue-other-customizer-options), [`isEqual.create()`](docs/API.md#isequalcreatecustomizer-options) |

### Compare settings from different sources

A saved setting may store a page size as a number while a form returns it as text. Use [`isEqual()`](docs/API.md#isequalvalue-other) when primitive types must match and [`isEqual.loose()`](docs/API.md#isequalloosevalue-other) when primitive conversions are acceptable throughout the data. Use [`isEqual.strict()`](docs/API.md#isequalstrictvalue-other) when primitive wrappers must also remain distinct from primitive values.

<!-- prettier-ignore -->
```javascript
import { isEqual } from 'go-equality';

const savedSettings = { pageSize: 25 };
const formSettings = { pageSize: '25' };

isEqual(savedSettings, formSettings);              // => false
isEqual.loose(savedSettings, formSettings);        // => true
isEqual.loose(savedSettings, { pageSize: '50' });  // => false
```

### Compare text without regard to case

Use [`isEqual.custom()`](docs/API.md#isequalcustomvalue-other-customizer-options) to ignore letter case in strings and apply standard comparison to other values, including counts. Use [`isEqual.create()`](docs/API.md#isequalcreatecustomizer-options) to reuse the custom rule.

<!-- prettier-ignore -->
```javascript
import { isEqual } from 'go-equality';

function ignoreCase(left, right) {
  if (typeof left === 'string' && typeof right === 'string') {
    return left.toLowerCase() === right.toLowerCase();
  }

  return undefined;
}

const saved = { text: 'Hello', count: 1 };
const current = { text: 'hello', count: 1 };
const changed = { text: 'hello', count: 2 };
const sameEntry = isEqual.create(ignoreCase);

isEqual(saved, current);                     // => false
isEqual.custom(saved, current, ignoreCase);  // => true
sameEntry(saved, current);                   // => true
sameEntry(saved, changed);                   // => false
```

This rule applies to every string pair the customiser receives. Use a separate comparison function when rules differ by field. See [Caller customisers](docs/API.md#caller-customisers) for return values, comparison order and fallback settings.

## API summary

See the **[full API documentation](docs/API.md)** for parameters,
return values, errors and examples.

The **fallback mode** supplies the standard comparison rules used when your customiser returns `undefined`. Set it with `options.mode`.

{{API_SUMMARY}}

## Behaviour

### Comparison modes

Every mode compares the contents of arrays and supported objects, including nested values.

| Rule                         | Default: [`isEqual`](docs/API.md#isequalvalue-other) | Strict: [`isEqual.strict`](docs/API.md#isequalstrictvalue-other) | Loose: [`isEqual.loose`](docs/API.md#isequalloosevalue-other) |
| ---------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| Primitive types              | Must match                                           | Must match                                                       | May be converted                                              |
| Primitive wrappers           | Compare the contained value                          | Preserve the wrapper                                             | Compare the contained value                                   |
| Ordinary object constructors | Must match                                           | Must match                                                       | Ignored                                                       |

See [Compare settings from different sources](#compare-settings-from-different-sources) for an example.

In every mode, `NaN` equals `NaN`, and positive and negative zero are equal. Loose mode does not convert arbitrary objects to primitives.

Default and strict modes also check `constructor` values. See the [full comparison rules](docs/API.md#comparison-rules) for constructor checks and the custom rules that can override standard comparison.

### Supported types

Supported objects also compare their own properties, subject to the exceptions below.

- **Primitive values:** Compare values using the selected default, strict or loose mode. Symbols match by identity.
- **Ordinary objects:** Compare their own properties and nested values.
- **`Array`:** Compare elements in order. An empty slot differs from an element containing `undefined`.
- **`Date`:** Compare timestamps. Two invalid dates compare equal.
- **`RegExp`:** Compare the pattern, flags and `lastIndex`.
- **`Map`:** Compare key/value pairs regardless of insertion order.
- **`Set`:** Compare members regardless of insertion order.
- **Custom class instances:** Compare their own properties. Private fields are not inspected automatically.
- **Typed arrays:** Compare element types, lengths and values.
- **Node.js `Buffer`:** Compare byte values.
- **`ArrayBuffer`:** Compare byte contents.
- **`SharedArrayBuffer`:** Compare byte contents. Shared backing memory must remain unchanged during comparison.
- **`DataView`:** Compare the bytes inside the view, rather than the entire backing buffer.
- **Primitive wrappers:** Compare the contained primitive values; strict mode also compares their own properties.
- **`arguments` objects:** Compare indexed values, length and custom own properties.
- **Objects without a prototype:** Compare the own properties of objects created with `Object.create(null)`.

Own properties belong directly to an object rather than being inherited. Non-enumerable and symbol-keyed properties are included. Arrays and supported built-ins also compare extra own properties, with exceptions for primitive wrappers and `arguments` objects.

Each `Map` entry or `Set` member must match a separate entry or member in the other collection.

**Compared by reference only:** `Promise`, `WeakMap`, `WeakSet`, functions and other unsupported values normally require the same reference. A custom equality rule can change this behaviour.

Circular references are supported. A shared child object can match separate child objects with the same contents. See the [supported-type tables](docs/API.md#supported-types) for the complete rules and [runtime support](#runtime-support) for optional native features.

### Errors and supported inputs

- Value mismatches return `false`.
- Invalid customisers, options, callback results or [`equals()`](docs/API.md#instance-equality-hooks) results throw `TypeError`.
- Errors thrown while reading inputs or running user code are passed to the caller.
- Compared data must have a finite structure and remain unchanged during comparison, including shared backing memory. Circular references are supported.

Proxy targets are not unwrapped. See [errors and supported inputs](docs/API.md#errors-and-supported-inputs) for proxy behaviour, binary-view errors and the complete input requirements.

## TypeScript

TypeScript declarations are included; no separate `@types` package is required.

Comparison functions accept two `unknown` values and return `boolean` without narrowing either input. [`isEqual.create()`](docs/API.md#isequalcreatecustomizer-options) returns a reusable comparator with the same input and result types. Customisers receive no bound object as `this`. Bind methods that need a receiver or call them from an arrow function.

Consumer declarations require TypeScript 3.0 or later. Node16 and NodeNext resolution require TypeScript 4.7 or later. Bundler resolution requires TypeScript 5.0 or later.

Named imports from function subpaths require Node16, NodeNext or Bundler resolution. With legacy `node` resolution, use named root imports or default subpath imports. Default subpath imports need `esModuleInterop` for CommonJS output, or `allowSyntheticDefaultImports` for ES module output.

See [TypeScript types](docs/API.md#typescript-types) for comparator, customiser, mode and option types, and [consumer compiler compatibility](https://github.com/fishgoldworks/go-equality/blob/master/CONTRIBUTING.md#consumer-typescript-compatibility) for tested configurations.

## Performance

Large `Map` or `Set` values with many possible matches can require substantial time and memory. Memory use can grow with the square of the collection size. Deep nesting is supported, and comparisons have no fixed time or memory budget.

Custom comparisons call your customiser before the built-in checks. For repeated comparisons with the same customiser and options, [`isEqual.create()`](docs/API.md#isequalcreatecustomizer-options) validates them once. Each call still compares the values and runs the customiser. The library leaves inputs intact and stores no comparison results between calls.

See the [benchmark and memory guide](https://github.com/fishgoldworks/go-equality/blob/master/CONTRIBUTING.md#benchmarks-and-memory) for measurement commands, workloads and limits.

## Migration

These changes apply when upgrading from 1.0.4 to 2.x.

- Replace internal `src/` imports with root imports such as [`isEqual`](docs/API.md#isequalvalue-other) from `go-equality`.
- Replace the browser global `Equality` with `goEquality`.
- Return `true` or `false` from instance [`equals()`](docs/API.md#instance-equality-hooks) methods. Either object can reject the comparison, and both must accept it to bypass structural checks.
- Convert objects explicitly when loose comparisons need their primitive values.
- Review comparisons involving built-in contents, own non-enumerable or symbol-keyed properties, sparse-array slots, wrappers and constructors.
- Expose the trusted host `Buffer` constructor before loading the library in a VM that compares host Buffers.
- Use Node.js 8.0.0 or later for CommonJS. See [Runtime support](#runtime-support) for ES module and browser requirements.

See the [1.0.4 migration guide](docs/migration.md#upgrade-from-104) for detailed upgrade steps and examples.

## Development

Use npm for development. Contributor tools require Node.js 22.18.0 or later on the 22.x line, or Node.js 24.0.0 or later. Contributor checks use TypeScript {{TYPESCRIPT_VERSION}}. See [Runtime support](#runtime-support) for consumer requirements.

```sh
npm ci
npm run build
npm test
```

Edit `scripts/README.template.md` and `scripts/API.template.md`. `npm run build` regenerates `README.md` and `docs/API.md`, then assembles the consumer package under `package/`, including the browser bundles in `package/dist/`. Use `npm run docs` for documentation-only updates.

Run the standard gate on a supported contributor runtime and point it to an exact Node.js 8.0.0 consumer executable.

```sh
npm run verify -- --node /path/to/node-8.0.0
```

`npm run verify` checks lint, formatting, generated documentation, source coverage, declarations, build recovery, package contents and installed consumers. `npm run verify:all` takes the same runtime flag and adds Chromium, Firefox and WebKit checks against the same archive, including the browser bundles and README example. See [browser setup](https://github.com/fishgoldworks/go-equality/blob/master/CONTRIBUTING.md#browser-verification) for the required Python and Playwright tooling.

The coverage badge measures executable source-line coverage. The documentation badge measures public API reference coverage. Neither badge guarantees correctness for every input.

See the [development guide](https://github.com/fishgoldworks/go-equality/blob/master/CONTRIBUTING.md) for local installation, build recovery and release verification.

## Further reading

- [Full API documentation](docs/API.md) covers signatures, parameters, examples and behavioural contracts.
- [Changelog](CHANGELOG.md) records release changes.
- [Development guide](https://github.com/fishgoldworks/go-equality/blob/master/CONTRIBUTING.md) covers contributor setup, verification, release and benchmark procedures.
- [Engine design](https://github.com/fishgoldworks/go-equality/blob/master/docs/design.md) explains comparison internals and optimisation constraints.
- [Test coverage map](https://github.com/fishgoldworks/go-equality/blob/master/docs/test-coverage.md) connects comparison contracts to regression suites and describes their limits.
- [Code quality](https://github.com/fishgoldworks/go-equality/blob/master/docs/code-quality.md) explains the tooling and formatting rules.

## Licence

Licensed under the [{{LICENSE}} licence](LICENSE.md).
