'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const runCleanups = require('./cleanup');
const { checkCompletion, reportingOptions } = require('./test-completion');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const coverage = args[0] === '--coverage';
const informational = args.length === 1 && ['--help', '-h', '--version', '-v'].includes(args[0]);

if (coverage && args.length !== 1) {
  throw Error('The coverage gate runs the complete suite. Use npm test to pass Node test options.');
}

const options = coverage
  ? [
      '--test-reporter=tap',
      '--experimental-test-coverage',
      '--test-coverage-include=index.js',
      '--test-coverage-include=src/**',
      '--test-coverage-exclude=**/temp/**',
      '--test-coverage-exclude=**/.tmp/**',
      '--test-coverage-lines=100',
      '--test-coverage-branches=100',
      '--test-coverage-functions=100'
    ]
  : args;

if (
  !informational &&
  !fs
    .readdirSync(path.join(root, 'test'))
    .some((name) => name.endsWith('.test.js') && fs.statSync(path.join(root, 'test', name)).isFile())
) {
  throw new Error('No ordinary JavaScript test files were found.');
}

const { added, nodeOptions } = reportingOptions(options);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-equality-test-completion-'));
const report = path.join(directory, 'completion.json');
const errors = [];
const environment = { ...process.env };

if (process.env.NODE_OPTIONS !== undefined) {
  environment.NODE_OPTIONS = nodeOptions;
}

// This CLI owns an independent run, even when invoked by a Node test worker.
delete environment.NODE_TEST_CONTEXT;

try {
  // Native reporters keep their destinations; a separate reporter observes
  // completion without parsing human output or wrapping test callbacks.
  const result = spawnSync(
    process.execPath,
    [
      '--test',
      '--test-reporter=' + pathToFileURL(path.join(__dirname, 'test-completion.js')).href,
      '--test-reporter-destination=' + report,
      ...added,
      ...options,
      'test/*.test.js'
    ],
    {
      cwd: root,
      env: environment,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: coverage ? ['inherit', 'pipe', 'inherit'] : 'inherit'
    }
  );

  if (result.error) {
    throw result.error;
  }

  if (coverage) {
    process.stdout.write(result.stdout);
  }

  process.exitCode = result.status ?? 1;
  if (result.status === 0 && !informational) {
    checkCompletion(report);
    if (coverage) {
      require('./coverage-inventory')(result.stdout, root);
    }
  }
} catch (error) {
  process.exitCode = 1;
  errors.push(error);
}

runCleanups([() => fs.rmSync(directory, { recursive: true, force: true })], errors);
