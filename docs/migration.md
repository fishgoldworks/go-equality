# Migration guide

[← Back to README](../README.md)

## Upgrade from 1.0.4

These changes were introduced in version 2.0. Existing 2.x applications do not need to repeat the 1.x upgrade steps.

- Replace internal `src/` imports with root imports. See the [import upgrade steps](#use-public-imports).
- Replace the browser global `Equality` with `goEquality`. See the [browser-global upgrade step](#rename-the-browser-global).
- Return booleans from instance [`equals()`](API.md#instance-equality-hooks) methods. See the [instance-hook upgrade guidance](#return-booleans-from-instance-hooks).
- Convert objects explicitly when loose comparisons need their primitive values. See the [coercion upgrade guidance](#convert-objects-explicitly).
- Account for built-in contents, own properties, sparse arrays, wrappers and constructors. See the [comparison upgrade guidance](#review-comparison-changes).
- Expose the trusted host `Buffer` constructor when comparing host Buffers in a VM. See the [VM Buffer setup](#expose-host-buffers-in-a-vm).
- Use a supported consumer runtime. See the [runtime upgrade guidance](#check-runtime-requirements).
- Version 2 uses the [MIT licence](../LICENSE.md); published 1.x packages retain their original licences.

### Use public imports

Import [`isEqual`](API.md#isequalvalue-other), [`isLooseEqual`](API.md#isequalloosevalue-other) and [`isStrictEqual`](API.md#isequalstrictvalue-other) from `go-equality`. Replace imports from internal `src/` paths; those paths are no longer public. Existing root calls remain supported.

### Rename the browser global

Replace `Equality` with `goEquality`, for example `const { isEqual } = goEquality;`.

### Return booleans from instance hooks

Make custom instance [`equals()`](API.md#instance-equality-hooks) methods return `true` or `false`. Either method can reject the comparison, and both must accept it to bypass the normal structural checks. For a partial rule that delegates to the library, use [`isEqual.custom()`](API.md#isequalcustomvalue-other-customizer-options) and return `undefined` when your rule does not apply.

### Convert objects explicitly

Loose mode no longer calls arbitrary object conversion methods such as `valueOf()` or `toString()`. Convert application values explicitly when that is your intended rule.

### Review comparison changes

Built-in types such as `Date`, `Map` and `Set` compare their contents. Review comparisons that previously depended on those contents being ignored.

Review comparisons that depend on wrapper objects, sparse arrays, symbol-keyed and non-enumerable properties, constructors or `RegExp` `lastIndex`. Version 2 applies the [documented comparison rules](API.md#comparison-rules) consistently.

### Expose host Buffers in a VM

When comparing host `Buffer` values inside a Node VM or sandbox, expose the host's trusted `Buffer` constructor before loading the library.

### Check runtime requirements

Use Node.js 8.0.0 or later for CommonJS. Check [runtime support](../README.md#runtime-support) for ES module and browser requirements.

See the [comparison rules](API.md#comparison-rules) and [changelog](../CHANGELOG.md) for the complete changes, including cycle and collection matching fixes.
