'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Per-file native summaries exclude the synthetic passing file test emitted
// when a worker exits zero without completing its registered callbacks.
async function* completionReporter(events) {
  const files = new Map();
  let suiteDirectives = 0;
  let total;

  for await (const { type, data } of events) {
    if (type === 'test:pass' && data.details?.type === 'suite' && (data.skip || data.todo)) {
      suiteDirectives++;
    }

    if (type === 'test:summary') {
      if (data.file) {
        files.set(path.resolve(data.file), { success: data.success, counts: data.counts });
      } else {
        total = { success: data.success, counts: data.counts };
      }
    }
  }

  yield JSON.stringify({ files: [...files], total, suiteDirectives }) + '\n';
}

function checkCompletion(filename) {
  let result;

  try {
    result = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    throw new Error('The independent test run did not finish its completion report.', { cause: error });
  }

  if (!result.total?.success) {
    throw new Error('The independent test run did not finish successfully.');
  }

  const files = new Map(result.files);

  // Node counts one synthetic file test for a completed empty/filter-only
  // worker. Any further file count lacks a genuine per-file completion.
  const completed = [...files.values()].reduce(
    (count, { counts }) => count + counts.tests + (counts.topLevel === 0 ? 1 : 0),
    0
  );

  if (completed !== result.total.counts.tests || [...files.values()].some((file) => !file.success)) {
    throw new Error('A test file exited without completing its native test run.');
  }

  const selected = [...files.values()].reduce(
    (count, { counts }) => count + counts.tests + counts.skipped + counts.todo,
    result.suiteDirectives
  );

  if (!selected) {
    throw new Error('No test cases completed or were explicitly skipped; check the selected test options.');
  }
}

// Read NODE_OPTIONS without changing it. Node uses spaces and double quotes,
// with backslash escaping inside quotes, rather than shell expansion.
function environmentOptions(value) {
  const tokens = [];
  let quoted = false;
  let start = -1;
  let decoded = '';

  for (let index = 0; index <= value.length; index++) {
    const character = value[index];

    if (index === value.length || (character === ' ' && !quoted)) {
      if (start !== -1) {
        tokens.push({ start, end: index, value: decoded });
      }

      start = -1;
      decoded = '';
      continue;
    }

    if (start === -1) {
      start = index;
    }

    if (character === '"') {
      quoted = !quoted;
    } else if (character === '\\' && quoted) {
      decoded += value[++index];
    } else {
      decoded += character;
    }
  }

  const reporters = [];
  const removed = [];

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const match = /^(--test[-_]reporter(?:[-_]destination)?)(?:=(.*))?$/.exec(token.value);

    if (match) {
      const argument = match[2] === undefined ? tokens[++index] : token;
      const setting = match[2] ?? argument?.value;

      if (setting === undefined) {
        throw new Error('Missing NODE_OPTIONS value for ' + match[1]);
      }

      reporters.push(match[1] + '=' + setting);
      removed.push({ start: token.start, end: argument.end });
    }
  }

  let retained = value;

  for (const range of removed.reverse()) {
    retained = retained.slice(0, range.start) + retained.slice(range.end);
  }

  return { reporters, retained, values: tokens.map((token) => token.value) };
}

function reportingOptions(options) {
  const inherited = environmentOptions(process.env.NODE_OPTIONS || '');
  let reporters = 0;
  let destinations = 0;
  let isolated = true;
  const otherValues = new Set([
    '--test-name-pattern',
    '--test-skip-pattern',
    '--require',
    '--import',
    '--loader',
    '--experimental-loader',
    '--conditions',
    '--test-tag',
    '--test-skip-tag',
    '--test-rerun-failures',
    '--test-concurrency',
    '--test-timeout',
    '--test-shard',
    '--test-global-setup',
    '--test-coverage-include',
    '--test-coverage-exclude',
    '--test-coverage-lines',
    '--test-coverage-branches',
    '--test-coverage-functions',
    '-r',
    '-C'
  ]);

  // Node stops parsing options at a file argument or --. Values consumed by
  // test options and preloads are not file boundaries.
  for (const all of [inherited.values, options]) {
    for (let index = 0; index < all.length; index++) {
      const option = all[index].replace(/^--[^=]+/, (name) => name.replace(/_/g, '-'));

      if (option === '--' || !option.startsWith('-')) {
        break;
      }

      const match = /^--(test-reporter|test-reporter-destination|(?:experimental-)?test-isolation)(?:=(.*))?$/.exec(
        option
      );

      if (match) {
        const value = match[2] ?? all[++index];

        if (match[1] === 'test-reporter') {
          reporters++;
        } else if (match[1] === 'test-reporter-destination') {
          destinations++;
        } else {
          isolated = value !== 'none';
        }
      } else if (otherValues.has(option)) {
        index++;
      }
    }
  }

  if (!isolated) {
    throw new Error('The maintained test runner requires process isolation to verify per-file completion.');
  }

  const added = [...inherited.reporters];

  if (!reporters && !destinations) {
    const major = Number(process.versions.node.split('.')[0]);
    const reporter = major === 22 && !process.stdout.isTTY ? 'tap' : 'spec';

    added.push('--test-reporter=' + reporter);
    reporters++;
  }

  if (reporters === 1 && !destinations) {
    added.push('--test-reporter-destination=stdout');
  }

  return { added, nodeOptions: inherited.retained };
}

module.exports = completionReporter;
module.exports.checkCompletion = checkCompletion;
module.exports.reportingOptions = reportingOptions;
