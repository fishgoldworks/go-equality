'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { graphEqual, perfectMatching } = require('../helpers/oracle');
const helper = path.join(__dirname, '../helpers/api.js');

function fixture(t, parent = os.tmpdir()) {
  const root = fs.mkdtempSync(path.join(parent, 'go-equality-test-infra-'));

  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entry = path.join(root, 'api.js');

  fs.writeFileSync(
    entry,
    `
    if (typeof module === 'object') {
      module.exports = { selected: 'commonjs' };
    } else if (typeof define === 'function') {
      define([], () => ({ selected: 'amd' }));
    } else {
      this.goEquality = { selected: 'global' };
    }
  `
  );

  return { root, entry };
}

function runnerEnvironment() {
  const env = { ...process.env };

  // An independent test process must not inherit Node's internal nesting marker.
  delete env.NODE_TEST_CONTEXT;

  return env;
}

function runnerFixture(t) {
  const { root } = fixture(t);

  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'test'));
  for (const filename of ['test.js', 'test-completion.js', 'coverage-inventory.js', 'cleanup.js']) {
    const source = path.join(__dirname, '../../scripts', filename);

    if (fs.existsSync(source)) {
      fs.copyFileSync(source, path.join(root, 'scripts', filename));
    }
  }

  return {
    root,
    marker: path.join(root, 'completed.json'),
    run(args = [], env = runnerEnvironment()) {
      return spawnSync(process.execPath, [path.join(root, 'scripts/test.js'), ...args], {
        cwd: os.tmpdir(),
        env,
        encoding: 'utf8',
        timeout: 15000
      });
    }
  };
}

for (const mode of [
  'no ordinary files',
  'no matching callback',
  'early exit',
  'exit during callback',
  'mixed completion',
  'printed count'
]) {
  test('main runner rejects incomplete execution: ' + mode, (t) => {
    const probe = runnerFixture(t);
    const write = (name, source) => fs.writeFileSync(path.join(probe.root, 'test', name), source);

    if (mode === 'no ordinary files') {
      write('compile-only.ts', 'THIS IS NOT RUNTIME JAVASCRIPT');
    } else if (mode === 'no matching callback') {
      write(
        'control.test.js',
        `require('node:test')('actual callback', () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
      );
    } else if (mode === 'exit during callback') {
      write('control.test.js', `require('node:test')('incomplete callback', () => {process.exit(0);});`);
    } else if (mode === 'mixed completion') {
      write(
        'passing.test.js',
        `require('node:test')('completed callback', () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
      );
      write('unfinished.test.js', `require('node:test')('unfinished callback', () => {}); process.exit(0);`);
    } else if (mode === 'printed count') {
      write('control.test.js', `console.log('# tests 9999\\n# pass 9999'); process.exit(0);`);
    } else {
      write('control.test.js', `require('node:test')('unreached callback', () => {}); process.exit(0);`);
    }

    const result = probe.run(mode === 'no matching callback' ? ['--test-name-pattern=missing-callback'] : []);

    assert.ifError(result.error);
    assert.notEqual(result.status, 0, 'A file count or zero exit must not conceal missing callback completion.');
    if (mode === 'mixed completion') {
      assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
    } else {
      assert.equal(fs.existsSync(probe.marker), false);
    }
  });
}

test('main runner preserves a valid filter and intentional skips with completed callbacks', (t) => {
  const probe = runnerFixture(t);

  fs.writeFileSync(
    path.join(probe.root, 'test/control.test.js'),
    `
const test = require('node:test');
test('chosen callback', async () => {
  await new Promise(resolve => setTimeout(resolve, 10));
  require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed');
});
test('unchosen callback', () => {throw Error('Filter was ignored');});
test.skip('chosen optional callback', () => {throw Error('Skip was ignored');});
`
  );
  fs.writeFileSync(
    path.join(probe.root, 'test/filtered-out.test.js'),
    `require('node:test')('another unchosen callback', () => {throw Error('Filter was ignored');});`
  );
  const result = probe.run(['--test-name-pattern=^chosen']);

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
  assert.doesNotMatch(result.stdout + result.stderr, /Filter was ignored|Skip was ignored/);
});

test('main runner preserves explicitly skipped-only and todo-only runs', (t) => {
  const probe = runnerFixture(t);

  fs.writeFileSync(
    path.join(probe.root, 'test/control.test.js'),
    `
const test = require('node:test');
test.skip('optional capability', () => {throw Error('Skip was ignored');});
test.todo('planned callback');
`
  );
  const result = probe.run();

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /optional capability/);
  assert.match(result.stdout, /planned callback/);
});

test('main runner preserves multiple native reporters and their destinations', (t) => {
  const probe = runnerFixture(t);
  const report = path.join(probe.root, 'report with spaces.txt');

  fs.writeFileSync(
    path.join(probe.root, 'test/control.test.js'),
    `require('node:test')('report callback', () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
  );
  const result = probe.run([
    '--test-reporter',
    'tap',
    '--test-reporter=dot',
    '--test-reporter-destination=stdout',
    '--test-reporter-destination',
    report
  ]);

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
  assert.match(result.stdout, /TAP version 13/);
  assert.match(fs.readFileSync(report, 'utf8'), /\./);
});

test('main runner preserves native underscore aliases for reporter options', (t) => {
  const probe = runnerFixture(t);
  const file = path.join(probe.root, 'test/control.test.js');

  fs.writeFileSync(
    file,
    `require('node:test')('alias callback', () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
  );
  const native = spawnSync(process.execPath, ['--test', '--test_reporter=tap', file], {
    env: runnerEnvironment(),
    encoding: 'utf8',
    timeout: 10000
  });

  assert.ifError(native.error);
  assert.equal(native.status, 0, native.stdout + native.stderr);
  fs.unlinkSync(probe.marker);
  const result = probe.run(['--test_reporter=tap']);

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
  assert.match(result.stdout, /TAP version 13/);
});

test('main runner accepts imported callbacks named for their source file', (t) => {
  const probe = runnerFixture(t);

  fs.writeFileSync(
    path.join(probe.root, 'named-helper.js'),
    `require('node:test')(__filename, () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
  );
  fs.writeFileSync(path.join(probe.root, 'test/control.test.js'), `require('../named-helper');`);
  const result = probe.run();

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
});

test('main runner preserves native informational output without requiring a test run', (t) => {
  const probe = runnerFixture(t);
  const result = probe.run(['--help']);

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Usage:/);
  assert.equal(fs.existsSync(probe.marker), false);
});

for (const mode of ['explicit isolation', 'environment isolation', 'environment reporter', 'force exit']) {
  test('main runner preserves native options: ' + mode, (t) => {
    if (mode === 'environment isolation' && !process.allowedNodeEnvironmentFlags.has('--test-isolation')) {
      t.skip('This Node version does not support isolation selection through NODE_OPTIONS.');

      return;
    }

    const probe = runnerFixture(t);
    const report = path.join(probe.root, 'native report with spaces.txt');

    fs.writeFileSync(
      path.join(probe.root, 'test/control.test.js'),
      `
require('node:test')('native option callback', () => {
  ${mode === 'force exit' ? 'setInterval(() => {}, 1000);' : ''}
  require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed');
});
`
    );
    const env = runnerEnvironment();
    let args = [];

    if (mode === 'environment isolation') {
      env.NODE_OPTIONS = (env.NODE_OPTIONS || '') + ' --test-isolation=process';
    } else if (mode === 'environment reporter') {
      env.NODE_OPTIONS =
        (env.NODE_OPTIONS || '') + ' --test-reporter=tap --test-reporter-destination=' + JSON.stringify(report);
    } else {
      args = [mode === 'force exit' ? '--test-force-exit' : '--experimental-test-isolation=process'];
    }

    const result = probe.run(args, env);

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed');
    if (mode === 'environment reporter') {
      assert.match(fs.readFileSync(report, 'utf8'), /TAP version 13/);
    }
  });
}

for (const mode of [
  'terminator',
  'positional file',
  'reporter and positional file',
  'inherited and positional reporters'
]) {
  test('main runner observes completion before caller inputs: ' + mode, (t) => {
    const probe = runnerFixture(t);

    fs.writeFileSync(
      path.join(probe.root, 'test/control.test.js'),
      `require('node:test')('input callback', () => require('node:fs').appendFileSync(${JSON.stringify(probe.marker)}, 'completed\\n'));`
    );
    const env = runnerEnvironment();
    const report = path.join(probe.root, 'inherited reporter.txt');
    const args = mode === 'terminator' ? ['--'] : ['test/control.test.js'];

    if (mode === 'reporter and positional file') {
      args.unshift('--test-reporter=tap');
    } else if (mode === 'inherited and positional reporters') {
      env.NODE_OPTIONS =
        (env.NODE_OPTIONS || '') + ' --test-reporter=dot --test-reporter-destination=' + JSON.stringify(report);
      args.unshift('--test-reporter=tap', '--test-reporter-destination=stdout');
    }

    const result = probe.run(args, env);

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed\n');
    if (mode === 'reporter and positional file' || mode === 'inherited and positional reporters') {
      assert.match(result.stdout, /TAP version 13/);
    }

    if (mode === 'inherited and positional reporters') {
      assert.match(fs.readFileSync(report, 'utf8'), /\./);
    }
  });
}

for (const [mode, args] of [
  ['positional reporter tail', ['test/control.test.js', '--test-reporter=tap']],
  ['terminated reporter tail', ['--', 'test/control.test.js', '--test-reporter=tap']],
  ['positional isolation tail', ['test/control.test.js', '--experimental-test-isolation=none']],
  ['terminated isolation tail', ['--', 'test/control.test.js', '--experimental-test-isolation=none']],
  ['separated concurrency', ['--test-concurrency', '1', 'test/control.test.js', '--test-reporter=tap']],
  ['separated filter', ['--test-name-pattern', 'tail callback', 'test/control.test.js', '--test-reporter=tap']]
]) {
  test('main runner preserves native argument boundaries: ' + mode, (t) => {
    const probe = runnerFixture(t);

    fs.writeFileSync(
      path.join(probe.root, 'test/control.test.js'),
      `require('node:test')('tail callback', () => require('node:fs').appendFileSync(${JSON.stringify(probe.marker)}, 'completed\\n'));`
    );
    const native = spawnSync(process.execPath, ['--test', ...args, 'test/*.test.js'], {
      cwd: probe.root,
      env: runnerEnvironment(),
      encoding: 'utf8',
      timeout: 10000
    });

    assert.ifError(native.error);
    assert.equal(native.status, 0, native.stdout + native.stderr);
    assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed\n');
    fs.unlinkSync(probe.marker);

    const result = probe.run(args);

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(probe.marker, 'utf8'), 'completed\n');
  });
}

for (const mode of ['module body', 'framework import']) {
  test('main runner rejects unverifiable non-isolated execution: ' + mode, (t) => {
    const probe = runnerFixture(t);

    fs.writeFileSync(
      path.join(probe.root, 'test/control.test.js'),
      mode === 'framework import' ? "require('node:test');" : "console.log('module body only');"
    );
    const result = probe.run(['--experimental-test-isolation=none']);

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /requires process isolation/);
  });
}

for (const directive of ['skip', 'todo']) {
  test('main runner preserves an explicitly ' + directive + '-only suite', (t) => {
    const probe = runnerFixture(t);

    fs.writeFileSync(
      path.join(probe.root, 'test/control.test.js'),
      `require('node:test').describe.${directive}('intentional suite', () => {});`
    );
    const result = probe.run();

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /intentional suite/);
  });
}

test('main runner still rejects an empty unmarked suite', (t) => {
  const probe = runnerFixture(t);

  fs.writeFileSync(
    path.join(probe.root, 'test/control.test.js'),
    "require('node:test').describe('empty suite', () => {});"
  );
  const result = probe.run();

  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
});

test('main runner preserves native rejection of a destination without a reporter', (t) => {
  const probe = runnerFixture(t);
  const file = path.join(probe.root, 'test/control.test.js');
  const option = '--test-reporter-destination=' + path.join(probe.root, 'orphan-report.txt');

  fs.writeFileSync(
    file,
    `require('node:test')('unreached callback', () => require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, 'completed'));`
  );
  const native = spawnSync(process.execPath, ['--test', option, file], {
    env: runnerEnvironment(),
    encoding: 'utf8',
    timeout: 10000
  });

  assert.ifError(native.error);
  assert.notEqual(native.status, 0);
  assert.match(native.stderr, /ERR_INVALID_ARG_VALUE/);
  const result = probe.run([option]);

  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ERR_INVALID_ARG_VALUE/);
  assert.equal(fs.existsSync(probe.marker), false);
});

test('main runner starts an independent suite from a real outer node:test worker', (t) => {
  const probe = runnerFixture(t);
  const outer = path.join(probe.root, 'outer.test.cjs');

  fs.writeFileSync(
    path.join(probe.root, 'test/control.test.js'),
    `
require('node:test')('inner callback', () => {
  require('node:fs').writeFileSync(${JSON.stringify(probe.marker)}, JSON.stringify({
    entry:process.env.EQUALITY_ENTRY, format:process.env.EQUALITY_FORMAT, sentinel:process.env.RUNNER_SENTINEL
  }));
});
`
  );
  fs.writeFileSync(
    outer,
    `
require('node:test')('real outer callback', () => {
  const assert = require('node:assert/strict');
  assert.ok(process.env.NODE_TEST_CONTEXT, 'The probe must enter a genuine Node test worker');
  const result = require('node:child_process').spawnSync(process.execPath, [${JSON.stringify(path.join(probe.root, 'scripts/test.js'))}], {
    env:process.env, encoding:'utf8', timeout:10000
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /recursive|skip.*test/i);
  assert.equal(require('node:fs').existsSync(${JSON.stringify(probe.marker)}), true, 'Inner callback did not complete');
});
`
  );
  const result = spawnSync(process.execPath, ['--test', outer], {
    env: {
      ...runnerEnvironment(),
      EQUALITY_ENTRY: 'preserved-entry',
      EQUALITY_FORMAT: 'global',
      RUNNER_SENTINEL: 'preserved-value'
    },
    encoding: 'utf8',
    timeout: 15000
  });

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(probe.marker, 'utf8')), {
    entry: 'preserved-entry',
    format: 'global',
    sentinel: 'preserved-value'
  });
});

function select(entry, format) {
  const env = { ...process.env, EQUALITY_ENTRY: entry };

  delete env.EQUALITY_FORMAT;
  delete env.EQUALITY_WITHOUT_BUFFER;
  if (format !== undefined) {
    env.EQUALITY_FORMAT = format;
  }

  const result = spawnSync(
    process.execPath,
    ['-e', `console.log(JSON.stringify(require(${JSON.stringify(helper)})))`],
    { env, encoding: 'utf8', timeout: 10000 }
  );

  assert.ifError(result.error);

  return result;
}

for (const format of [undefined, 'commonjs', 'global', 'amd']) {
  test(`API selection uses the requested loader: ${format ?? 'default'}`, (t) => {
    const { entry } = fixture(t);
    const result = select(entry, format);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { selected: format ?? 'commonjs' });
  });
}

for (const format of ['', 'globla', 'esm']) {
  test(`API selection rejects an unsupported explicit format: ${JSON.stringify(format)}`, (t) => {
    const { entry } = fixture(t);
    const result = select(entry, format);

    assert.notEqual(result.status, 0, 'Unsupported formats must not become a CommonJS run');
    assert.match(result.stderr, /Unsupported EQUALITY_FORMAT/);
    assert.equal(result.stdout, '');
  });
}

for (const entry of ['', '   ']) {
  test(`API selection rejects an empty explicit entry: ${JSON.stringify(entry)}`, () => {
    const result = select(entry);

    assert.notEqual(result.status, 0, 'An explicit empty entry must not select the checkout');
    assert.match(result.stderr, /EQUALITY_ENTRY must name/);
  });
}

test('an explicitly missing API entry is never replaced by checkout code', (t) => {
  const { root } = fixture(t);
  const result = select(path.join(root, 'missing.js'));

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing\.js/);
});

test('main runner forwards Node options before JS test paths and excludes compile-only files', (t) => {
  const { root } = fixture(t);

  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'test'));
  for (const name of ['test.js', 'test-completion.js', 'cleanup.js']) {
    fs.copyFileSync(path.join(__dirname, '../../scripts', name), path.join(root, 'scripts', name));
  }

  fs.writeFileSync(
    path.join(root, 'test/selected.test.js'),
    `
    const test = require('node:test');
    test('selected-control', () => {});
    test('not-selected', () => { throw Error('filter failed'); });
  `
  );
  fs.writeFileSync(path.join(root, 'test/not-runtime.ts'), 'THIS IS NOT EXECUTABLE JAVASCRIPT');
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/test.js'), '--test-name-pattern=selected-control'],
    { cwd: os.tmpdir(), env: runnerEnvironment(), encoding: 'utf8', timeout: 10000 }
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /selected-control/);
  assert.doesNotMatch(result.stdout + result.stderr, /filter failed|SyntaxError/);
});

test('main runner propagates a real child test failure instead of reporting success', (t) => {
  const { root } = fixture(t);

  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'test'));
  for (const name of ['test.js', 'test-completion.js', 'cleanup.js']) {
    fs.copyFileSync(path.join(__dirname, '../../scripts', name), path.join(root, 'scripts', name));
  }

  fs.writeFileSync(
    path.join(root, 'test/fails.test.js'),
    `
    require('node:test')('failure-control', () => { throw Error('intended test failure'); });
  `
  );
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/test.js')], {
    env: runnerEnvironment(),
    encoding: 'utf8',
    timeout: 10000
  });

  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /intended test failure/);
});

test('the native coverage gate excludes experiments recursively and rejects unloaded runtime modules', (t) => {
  const artifactRoot = path.join(__dirname, '../../artifacts');

  fs.mkdirSync(artifactRoot, { recursive: true });
  const { root } = fixture(t, artifactRoot);

  for (const directory of ['scripts', 'test', 'src/temp', 'src/nested/temp/deep', 'src/.tmp/deep', 'src/nested/.tmp']) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }

  for (const script of ['test.js', 'test-completion.js', 'coverage-inventory.js', 'cleanup.js']) {
    fs.copyFileSync(path.join(__dirname, '../../scripts', script), path.join(root, 'scripts', script));
  }

  fs.writeFileSync(path.join(root, 'index.js'), "module.exports = require('./src/nested/loaded');\n");
  fs.writeFileSync(path.join(root, 'src/nested/loaded.js'), 'module.exports = () => true;\n');

  for (const excluded of ['src/temp/probe.js', 'src/nested/temp/deep/probe.cjs', 'src/nested/.tmp/probe.js']) {
    fs.writeFileSync(path.join(root, excluded), 'module.exports = () => false;\n');
  }

  fs.writeFileSync(path.join(root, 'src/.tmp/deep/probe.mjs'), 'export default () => false;\n');

  fs.writeFileSync(
    path.join(root, 'test/coverage.test.js'),
    `
    require('node:test')('load runtime and excluded experiments', async () => {
      require('node:assert/strict').equal(require('../index')(), true);
      require('../src/temp/probe.js');
      require('../src/nested/temp/deep/probe.cjs');
      require('../src/nested/.tmp/probe.js');
      await import('../src/.tmp/deep/probe.mjs');
    });
  `
  );
  const runCoverage = () =>
    spawnSync(process.execPath, [path.join(root, 'scripts/test.js'), '--coverage'], {
      env: runnerEnvironment(),
      encoding: 'utf8',
      timeout: 10000
    });
  const complete = runCoverage();

  assert.ifError(complete.error);
  assert.equal(complete.status, 0, complete.stdout + complete.stderr);
  assert.match(complete.stdout, /# all files\s+\|\s+100\.00\s+\|\s+100\.00\s+\|\s+100\.00/);
  assert.doesNotMatch(complete.stdout, /probe\.(?:js|cjs|mjs)/);

  fs.writeFileSync(path.join(root, 'src/nested/unloaded.js'), 'module.exports = () => false;\n');
  const incomplete = runCoverage();

  assert.ifError(incomplete.error);
  assert.notEqual(incomplete.status, 0);
  assert.match(incomplete.stdout, /# all files\s+\|\s+100\.00\s+\|\s+100\.00\s+\|\s+100\.00/);
  assert.match(incomplete.stderr, /Missing source coverage entry: src\/nested\/unloaded\.js/);
});

test('reference assignment search rejects contention and accepts a reassignment', () => {
  assert.equal(perfectMatching([]), true);
  assert.equal(
    perfectMatching([
      [true, false],
      [true, false]
    ]),
    false
  );
  assert.equal(
    perfectMatching([
      [true, true],
      [true, false]
    ]),
    true
  );
});

test('reference graph oracle agrees with manually specified cyclic and false controls', () => {
  const left = { value: 1 };
  const equal = { value: 1 };
  const loose = { value: '1' };

  left.next = left;
  equal.next = equal;
  loose.next = loose;
  for (const mode of ['isEqual', 'isLooseEqual', 'isStrictEqual']) {
    assert.equal(graphEqual(left, equal, mode), true);
    assert.equal(graphEqual(left, { value: 1, next: null }, mode), false);
    assert.equal(graphEqual(left, loose, mode), mode === 'isLooseEqual');
  }
});
