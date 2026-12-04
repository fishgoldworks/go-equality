'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

test('jsconfig discovers maintained JavaScript while excluding experiments and root outputs', (t) => {
  const artifacts = path.join(__dirname, '../../artifacts');

  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'go-equality-jsconfig-'));

  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, '../../jsconfig.json'), path.join(root, 'jsconfig.json'));

  const maintained = [
    'benchmarks/owned.js',
    'index.js',
    'scripts/owned.js',
    'src/owned.js',
    'src/templates/owned.js',
    'test/package/fixtures/consumer.js',
    'test/tooling/owned.test.js'
  ];
  const excluded = [
    '.go-equality-build-probe/index.js',
    '.tmp/a/probe.js',
    'artifacts/report.js',
    'coverage/report.js',
    'nested/.tmp/deep/probe.mjs',
    'nested/temp/deep/probe.cjs',
    'node_modules/vendor/index.js',
    'package/index.js',
    'package/src/owned.js',
    'src/.tmp/deep/probe.js',
    'src/temp/deep/probe.js',
    'temp/a/probe.js'
  ];

  for (const file of [...maintained, ...excluded]) {
    const target = path.join(root, file);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '');
  }

  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'jsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      }
    }
  );
  const files = config.fileNames.map((file) => path.relative(root, file).split(path.sep).join('/')).sort();
  const sourceImport = ts.resolveModuleName('owned', path.join(root, 'scripts/owned.js'), config.options, ts.sys);

  assert.deepEqual(config.errors, []);
  assert.equal(config.options.allowJs, true);
  assert.ok(sourceImport.resolvedModule, 'baseUrl must resolve maintained source imports.');
  assert.equal(path.normalize(sourceImport.resolvedModule.resolvedFileName), path.join(root, 'src/owned.js'));
  assert.deepEqual(files, maintained);
});
