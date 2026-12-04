'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const python = process.env.PYTHON || 'python';
const pythonAvailable = spawnSync(python, ['--version'], { encoding: 'utf8' }).status === 0;

function fixture(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-equality-release-test-'));

  try {
    const commands = path.join(directory, 'commands.jsonl');
    const npm = path.join(directory, 'npm.cjs');

    fs.writeFileSync(
      npm,
      `
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(commands)}, JSON.stringify(process.argv.slice(2)) + '\\n');
console.error('Injected npm failure');
process.exit(31);
`
    );
    callback(directory, commands, npm);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function invoke(script, args, npm, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...env, npm_execpath: npm }
  });
}

test('a missing supplied tarball fails before any npm command', () => {
  fixture((directory, commands, npm) => {
    const result = invoke(
      path.join(root, 'scripts/test-package.js'),
      ['--tarball', path.join(directory, 'missing.tgz')],
      npm
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Tarball does not exist/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('package checks install the exact supplied bytes and propagate install failures', () => {
  fixture((directory, commands, npm) => {
    const tarball = path.join(directory, 'candidate with spaces.tgz');
    const bytes = Buffer.from('release candidate sentinel');

    fs.writeFileSync(tarball, bytes);
    const result = invoke(path.join(root, 'scripts/test-package.js'), ['--tarball', tarball], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Injected npm failure/);
    assert.match(result.stdout, new RegExp(createHash('sha256').update(bytes).digest('hex')));
    const calls = fs
      .readFileSync(commands, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'install');
    assert.equal(calls[0].at(-1), tarball);
    assert.deepEqual(fs.readFileSync(tarball), bytes);
  });
});

test(
  'browser verification rejects a missing supplied tarball before loading browser tools',
  { skip: pythonAvailable ? false : 'Optional Python browser tooling is unavailable.' },
  () => {
    fixture((directory) => {
      const result = spawnSync(
        python,
        [path.join(root, 'scripts/test-browser.py'), '--tarball', path.join(directory, 'missing.tgz')],
        { encoding: 'utf8', timeout: 30000 }
      );

      assert.equal(result.error, undefined);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Tarball does not exist/);
    });
  }
);

function packFixture(directory) {
  const scripts = path.join(directory, 'scripts');

  fs.mkdirSync(scripts);
  for (const name of ['pack-package.js', 'release-tools.js', 'package-layout.js']) {
    fs.copyFileSync(path.join(root, 'scripts', name), path.join(scripts, name));
  }

  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'release-fixture',
      version: '1.0.0',
      files: ['index.js', 'dist'],
      scripts: { build: 'node build.cjs', prepack: 'node -e "process.exit(92)"' }
    })
  );
  fs.writeFileSync(path.join(directory, 'index.js'), 'module.exports = true;\n');

  return path.join(scripts, 'pack-package.js');
}

function directoryAlias(context, target, link, type = process.platform === 'win32' ? 'junction' : 'dir') {
  try {
    fs.symlinkSync(target, link, type);

    return link;
  } catch (error) {
    if (process.platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES')) {
      context.skip('Windows does not permit this filesystem alias in the current environment.');

      return undefined;
    }

    throw error;
  }
}

const unsafePackDestinations = [
  ['generated root', (_context, _directory, generated) => generated],
  [
    'existing generated descendant',
    (_context, _directory, generated) => {
      const child = path.join(generated, 'candidates');

      fs.mkdirSync(child);

      return child;
    }
  ],
  ['new generated descendants', (_context, _directory, generated) => path.join(generated, 'new', 'candidates')],
  [
    'directory alias',
    (context, directory, generated) => directoryAlias(context, generated, path.join(directory, 'alias'))
  ],
  [
    'alias with new descendants',
    (context, directory, generated) => {
      const alias = directoryAlias(context, generated, path.join(directory, 'alias'));

      return alias && path.join(alias, 'new', 'candidates');
    }
  ],
  [
    'symbolic directory link',
    (context, directory, generated) => directoryAlias(context, generated, path.join(directory, 'symlink'), 'dir')
  ],
  [
    'physical generated root',
    (context, directory, generated) => {
      const target = path.join(directory, 'physical-package');

      fs.renameSync(generated, target);

      return directoryAlias(context, target, generated) && path.join(target, 'new', 'candidates');
    }
  ],
  [
    'cyclic directory aliases',
    (context, directory) => {
      const left = path.join(directory, 'left');
      const right = path.join(directory, 'right');

      return (
        directoryAlias(context, right, left) && directoryAlias(context, left, right) && path.join(left, 'candidates')
      );
    }
  ],
  ...['broken alias', 'broken alias with new descendants'].map((name) => [
    name,
    (context, directory) => {
      const target = path.join(directory, 'removed');

      fs.mkdirSync(target);
      const alias = directoryAlias(context, target, path.join(directory, 'broken'));

      if (!alias) {
        return undefined;
      }

      fs.rmdirSync(target);

      return name === 'broken alias' ? alias : path.join(alias, 'new', 'candidates');
    }
  ])
];

for (const [name, select] of unsafePackDestinations) {
  test('packing rejects ' + name + ' before running any build or pack command', (context) => {
    fixture((directory, commands, npm) => {
      const script = packFixture(directory);
      const generated = path.join(directory, 'package');

      fs.mkdirSync(generated);
      fs.writeFileSync(path.join(generated, 'retained.tgz'), 'previous candidate');
      fs.writeFileSync(path.join(generated, 'retained.tgz.sha256'), 'previous digest');
      const destination = select(context, directory, generated);

      if (!destination) {
        return;
      }

      const result = invoke(script, ['--destination', destination], npm);

      assert.notEqual(result.status, 0);
      assert.equal(fs.existsSync(commands), false, 'Invalid destinations must fail before npm or the builder runs.');
      assert.notEqual(result.stderr, '');
      assert.equal(fs.readFileSync(path.join(generated, 'retained.tgz'), 'utf8'), 'previous candidate');
      assert.equal(fs.readFileSync(path.join(generated, 'retained.tgz.sha256'), 'utf8'), 'previous digest');
      assert.deepEqual(
        fs.readdirSync(generated).sort(),
        name === 'existing generated descendant'
          ? ['candidates', 'retained.tgz', 'retained.tgz.sha256']
          : ['retained.tgz', 'retained.tgz.sha256']
      );
    });
  });
}

for (const inside of [true, false]) {
  test(
    'real build and controlled pack failure preserve the ' +
      (inside ? 'rejected generated' : 'accepted external') +
      ' candidate',
    () => {
      fixture((directory, commands, npm) => {
        for (const name of [
          'scripts',
          'src',
          'index.js',
          'index.d.ts',
          'package.json',
          'README.md',
          'docs',
          'CHANGELOG.md',
          'LICENSE.md'
        ]) {
          fs.cpSync(path.join(root, name), path.join(directory, name), { recursive: true });
        }

        const destination = path.join(directory, inside ? 'package' : 'package-output', 'candidates');

        fs.mkdirSync(destination, { recursive: true });
        const archive = path.join(destination, 'retained.tgz');

        fs.writeFileSync(archive, 'previous archive');
        fs.writeFileSync(archive + '.sha256', 'previous digest');
        fs.writeFileSync(
          npm,
          `
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(commands)}, JSON.stringify(args) + '\\n');
if (args[0] === 'run' && args[1] === 'build') {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'scripts/build.js')], {cwd:__dirname,stdio:'inherit'});
  if (result.error) throw result.error;
  process.exit(result.status === null ? 1 : result.status);
}
console.error('Controlled pack failure after real build');
process.exit(31);
`
        );
        const result = invoke(path.join(directory, 'scripts/pack-package.js'), ['--destination', destination], npm, {
          NODE_PATH: path.join(root, 'node_modules')
        });

        assert.notEqual(result.status, 0);
        assert.equal(fs.existsSync(archive), true, 'The previous candidate must survive the failed operation.');
        assert.equal(fs.readFileSync(archive, 'utf8'), 'previous archive');
        assert.equal(fs.readFileSync(archive + '.sha256', 'utf8'), 'previous digest');
        if (inside) {
          assert.equal(fs.existsSync(commands), false);
        } else {
          assert.match(result.stderr, /Controlled pack failure after real build/);
          const calls = fs
            .readFileSync(commands, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));

          assert.deepEqual(
            calls.map((args) => args[0]),
            ['run', 'pack']
          );
          assert.ok(fs.existsSync(path.join(directory, 'package/dist/go-equality.min.js')));
          assert.deepEqual(fs.readdirSync(destination).sort(), ['retained.tgz', 'retained.tgz.sha256']);
        }
      });
    }
  );
}

test('packing accepts an external directory alias with missing descendants', (context) => {
  fixture((directory) => {
    const script = packFixture(directory);

    writePackBuild(directory);
    const target = path.join(directory, 'package-output');

    fs.mkdirSync(target);
    const alias = directoryAlias(context, target, path.join(directory, 'outside-alias'));

    if (!alias) {
      return;
    }

    const destination = path.join(alias, 'new', 'candidates');
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    const packed = JSON.parse(result.stdout.trim().split('\n').at(-1));

    assert.equal(packed.tarball, path.join(destination, 'release-fixture-1.0.0.tgz'));
    assert.equal(packed.sha256, createHash('sha256').update(fs.readFileSync(packed.tarball)).digest('hex'));
    assert.ok(fs.existsSync(path.join(target, 'new/candidates/release-fixture-1.0.0.tgz.sha256')));
  });
});

test('private development manifest rejects ordinary packing', () => {
  const metadata = require('../../package.json');

  assert.equal(metadata.private, true);
  assert.equal(metadata.exports, undefined);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'pack', '--dry-run'], {
    cwd: root,
    encoding: 'utf8'
  });

  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /pack:package/);
});

test('packing builds once, skips recursive hooks, and records the actual archive digest', () => {
  fixture((directory) => {
    const script = packFixture(directory);

    fs.writeFileSync(
      path.join(directory, 'build.cjs'),
      `
const fs = require('node:fs');
fs.appendFileSync('build-count.txt', 'built\\n');
fs.mkdirSync('package/dist', {recursive:true});
fs.writeFileSync('package/dist/current.js', 'module.exports = true;');
fs.writeFileSync('package/index.js', 'module.exports = true;');
fs.writeFileSync('package/package.json', JSON.stringify({name:'release-fixture',version:'1.0.0',files:['index.js','dist']}));
`
    );
    const destination = path.join(directory, 'candidate');
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    const packed = JSON.parse(result.stdout.trim().split('\n').at(-1));

    assert.equal(fs.readFileSync(path.join(directory, 'build-count.txt'), 'utf8'), 'built\n');
    assert.equal(packed.tarball, path.join(destination, 'release-fixture-1.0.0.tgz'));
    assert.equal(packed.sha256, createHash('sha256').update(fs.readFileSync(packed.tarball)).digest('hex'));
    assert.equal(fs.readFileSync(packed.tarball + '.sha256', 'utf8'), packed.sha256 + '  release-fixture-1.0.0.tgz\n');
  });
});

test('a failed build prevents packing and retains child diagnostics', () => {
  fixture((directory) => {
    const script = packFixture(directory);

    fs.writeFileSync(path.join(directory, 'build.cjs'), 'console.error("Build regression sentinel");process.exit(37);');
    const destination = path.join(directory, 'candidate');
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Build regression sentinel/);
    assert.equal(fs.existsSync(path.join(destination, 'release-fixture-1.0.0.tgz')), false);
  });
});

function writePackBuild(directory) {
  fs.writeFileSync(
    path.join(directory, 'build.cjs'),
    `
const fs = require('node:fs');
fs.appendFileSync('build-count.txt', 'built\\n');
fs.mkdirSync('package', {recursive:true});
fs.copyFileSync('index.js', 'package/index.js');
fs.writeFileSync('package/package.json', JSON.stringify({
  name:'release-fixture',version:'1.0.0',files:['index.js'],
  scripts:{prepack:'node -e "process.exit(93)"'}
}));
`
  );
}

test('packing overrides inherited dry-run and replaces an old candidate with fresh build output', () => {
  fixture((directory) => {
    const script = packFixture(directory);

    writePackBuild(directory);
    const destination = path.join(directory, 'candidate with spaces');
    const first = invoke(script, ['--destination', destination], process.env.npm_execpath);

    assert.equal(first.status, 0, first.stdout + first.stderr);
    const previous = JSON.parse(first.stdout.trim().split('\n').at(-1));
    const oldBytes = fs.readFileSync(previous.tarball);

    fs.writeFileSync(path.join(directory, 'index.js'), 'module.exports = "fresh build marker";\n');
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath, {
      npm_config_dry_run: 'true'
    });

    assert.equal(result.status, 0, result.stdout + result.stderr);
    const current = JSON.parse(result.stdout.trim().split('\n').at(-1));

    assert.equal(
      fs.readFileSync(path.join(directory, 'package/index.js'), 'utf8').includes('fresh build marker'),
      true
    );
    assert.notDeepEqual(fs.readFileSync(current.tarball), oldBytes, 'The old archive must not pass as fresh output.');
    assert.ok(gunzipSync(fs.readFileSync(current.tarball)).includes(Buffer.from('fresh build marker')));
    assert.equal(current.tarball, previous.tarball);
    assert.equal(current.sha256, createHash('sha256').update(fs.readFileSync(current.tarball)).digest('hex'));
    assert.equal(
      fs.readFileSync(current.tarball + '.sha256', 'utf8'),
      current.sha256 + '  release-fixture-1.0.0.tgz\n'
    );
    assert.equal(fs.readFileSync(path.join(directory, 'build-count.txt'), 'utf8'), 'built\nbuilt\n');
    assert.deepEqual(fs.readdirSync(destination).sort(), [
      'release-fixture-1.0.0.tgz',
      'release-fixture-1.0.0.tgz.sha256'
    ]);
  });
});

function previousPack(directory) {
  const destination = path.join(directory, 'candidate');

  fs.mkdirSync(destination);
  const tarball = path.join(destination, 'release-fixture-1.0.0.tgz');
  const archive = Buffer.from('previous candidate bytes');
  const digest = createHash('sha256').update(archive).digest('hex') + '  release-fixture-1.0.0.tgz\n';

  fs.writeFileSync(tarball, archive);
  fs.writeFileSync(tarball + '.sha256', digest);

  return () => {
    assert.deepEqual(fs.readFileSync(tarball), archive);
    assert.equal(fs.readFileSync(tarball + '.sha256', 'utf8'), digest);
    assert.deepEqual(fs.readdirSync(destination).sort(), [
      'release-fixture-1.0.0.tgz',
      'release-fixture-1.0.0.tgz.sha256'
    ]);
  };
}

for (const failure of ['missing output', 'partial output']) {
  test('packing preserves the previous candidate and checksum after ' + failure, () => {
    fixture((directory, _commands, npm) => {
      const script = packFixture(directory);

      writePackBuild(directory);
      const checkPrevious = previousPack(directory);

      fs.writeFileSync(
        npm,
        `
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] !== 'pack') {
  const result = spawnSync(process.execPath, [${JSON.stringify(process.env.npm_execpath)}, ...args], {stdio:'inherit'});
  if (result.error) throw result.error;
  process.exit(result.status === null ? 1 : result.status);
}
const destination = args[args.indexOf('--pack-destination') + 1];
if (${JSON.stringify(failure)} === 'partial output') {
  fs.writeFileSync(path.join(destination, 'release-fixture-1.0.0.tgz'), 'partial archive');
  console.error('Packing failure sentinel');
  process.exit(31);
}
console.log(JSON.stringify([{filename:'release-fixture-1.0.0.tgz'}]));
`
      );
      const result = invoke(script, ['--destination', path.join(directory, 'candidate')], npm);

      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, failure === 'missing output' ? /Tarball does not exist/ : /Packing failure sentinel/);
      checkPrevious();
    });
  });
}

for (const mode of [
  'truncated gzip',
  'corrupt gzip',
  'non-tar gzip',
  'invalid header checksum',
  'truncated tar',
  'truncated entry',
  'non-ASCII numeric header',
  'non-ASCII whitespace header',
  'unterminated checksum',
  'missing end blocks',
  'duplicate entry',
  'unsafe entry path',
  'symbolic link entry',
  'file used as directory',
  'invalid manifest',
  'wrong package identity',
  'missing reported file',
  'duplicate reported file',
  'wrong reported size',
  'wrong reported identity',
  'prefix without ustar marker',
  'prefix with unknown ustar version',
  'ustar prefix',
  'legacy tar name',
  'valid archive'
]) {
  test('fresh packing validates ' + mode + ' before replacing the previous candidate pair', () => {
    fixture((directory, _commands, npm) => {
      const script = packFixture(directory);

      writePackBuild(directory);
      const checkPrevious = previousPack(directory);
      const destination = path.join(directory, 'candidate');

      fs.writeFileSync(
        npm,
        `
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [${JSON.stringify(process.env.npm_execpath)}, ...args], {encoding:'utf8'});
if (result.error) throw result.error;
if (result.status !== 0 || args[0] !== 'pack') {
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  process.exit(result.status === null ? 1 : result.status);
}
const reports = JSON.parse(result.stdout);
const archive = path.join(args[args.indexOf('--pack-destination') + 1], reports[0].filename);
let bytes = fs.readFileSync(archive);
function checksum(tar, terminated = true) {
  tar.fill(32, 148, 156);
  const sum = tar.subarray(0, 512).reduce((total, byte) => total + byte, 0);
  const field = terminated ? sum.toString(8).padStart(6, '0') + '\\0 ' : sum.toString(8).padStart(8, '0');
  tar.write(field, 148, 8, 'ascii');
}
const mode = ${JSON.stringify(mode)};
if (mode === 'truncated gzip') bytes = bytes.subarray(0, 2);
else if (mode === 'corrupt gzip') bytes[bytes.length - 8] ^= 1;
else if (mode === 'non-tar gzip') bytes = zlib.gzipSync('not a tar archive');
else {
  let tar = zlib.gunzipSync(bytes);
  if (mode === 'invalid header checksum') tar[0] ^= 1;
  else if (mode === 'unterminated checksum') checksum(tar, false);
  else if (mode === 'truncated tar') tar = tar.subarray(0, 512);
  else if (mode === 'missing end blocks') tar = tar.subarray(0, tar.length - 1024);
  else if (mode === 'duplicate entry') {
    const size = parseInt(tar.subarray(124, 136).toString('ascii'), 8);
    tar = Buffer.concat([tar.subarray(0, 512 + Math.ceil(size / 512) * 512), tar]);
  } else if (['prefix without ustar marker', 'prefix with unknown ustar version', 'ustar prefix', 'legacy tar name'].includes(mode)) {
    if (mode !== 'legacy tar name') {
      if (!tar.subarray(0, 100).toString('utf8').startsWith('package/index.js\\0'))
        throw Error('First entry fixture changed');
      tar.fill(0, 0, 100);
      tar.write('index.js');
      tar.fill(0, 345, 500);
      tar.write('package', 345);
    }
    if (mode === 'prefix without ustar marker' || mode === 'legacy tar name') tar.fill(0, 257, 265);
    else if (mode === 'prefix with unknown ustar version') tar.write('99', 263, 2, 'ascii');
    checksum(tar);
  } else if (['unsafe entry path', 'symbolic link entry', 'file used as directory', 'truncated entry', 'non-ASCII numeric header', 'non-ASCII whitespace header'].includes(mode)) {
    if (mode === 'truncated entry') tar.write('77777777777\\0', 124, 12, 'ascii');
    else if (mode === 'non-ASCII numeric header') tar[124] |= 128;
    else if (mode === 'non-ASCII whitespace header') {
      if (tar[124] !== 48 || tar[125] !== 48) throw Error('Numeric fixture prefix changed');
      tar[124] = 194;
      tar[125] = 160;
    }
    else if (mode === 'symbolic link entry') tar[156] = 50;
    else {
      if (mode === 'file used as directory') {
        if (!tar.subarray(0, 100).toString('utf8').startsWith('package/index.js\\0'))
          throw Error('First entry fixture changed');
        reports[0].files.find((file) => file.path === 'index.js').path = 'package.json/nested.js';
      }
      tar.fill(0, 0, 100);
      tar.write(mode === 'unsafe entry path' ? 'package/../escape.js' : 'package/package.json/nested.js');
    }
    checksum(tar);
  } else if (mode === 'invalid manifest' || mode === 'wrong package identity') {
    const current = '"name":"release-fixture"';
    const replacement = mode === 'invalid manifest' ? '"name":!release-fixture"' : '"name":"another-fixture"';
    const start = tar.indexOf(Buffer.from(current));
    if (start < 0) throw Error('Manifest fixture not found');
    tar.write(replacement, start);
  } else if (mode === 'missing reported file') reports[0].files.pop();
  else if (mode === 'duplicate reported file') reports[0].files.push(reports[0].files[0]);
  else if (mode === 'wrong reported size') reports[0].files[0].size++;
  else if (mode === 'wrong reported identity') reports[0].name = 'another-fixture';
  bytes = zlib.gzipSync(tar);
}
fs.writeFileSync(archive, bytes);
console.log(JSON.stringify(reports));
`
      );
      const result = invoke(script, ['--destination', destination], npm);

      assert.ifError(result.error);
      if (['valid archive', 'ustar prefix', 'legacy tar name'].includes(mode)) {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        const current = JSON.parse(result.stdout.trim().split('\n').at(-1));

        assert.ok(gunzipSync(fs.readFileSync(current.tarball)).includes(Buffer.from('module.exports = true;')));
        assert.equal(current.sha256, createHash('sha256').update(fs.readFileSync(current.tarball)).digest('hex'));
      } else {
        assert.notEqual(result.status, 0, 'Invalid fresh output must be rejected before candidate replacement.');
        assert.match(result.stderr, /Packed archive/);
        checkPrevious();
      }

      assert.deepEqual(fs.readdirSync(destination).sort(), [
        'release-fixture-1.0.0.tgz',
        'release-fixture-1.0.0.tgz.sha256'
      ]);
    });
  });
}

for (const entry of ['pack-package.js', 'verify.js']) {
  test(entry + ' CLI preserves nested errors, causes and recovery properties', () => {
    fixture((directory) => {
      const script = packFixture(directory);

      fs.copyFileSync(path.join(root, 'scripts/verify.js'), path.join(directory, 'scripts/verify.js'));
      const preload = path.join(directory, 'nested-failure.cjs');

      fs.writeFileSync(
        preload,
        `
const childProcess = require('node:child_process');
const cause = new Error('Nested cause sentinel');
cause.tarball = 'retained archive sentinel';
const primary = new Error('Primary failure sentinel', {cause});
primary.committed = true;
primary.recoveryDirectory = 'recovery directory sentinel';
const failure = new AggregateError([primary, new Error('Recovery failure sentinel')], 'Outer failure sentinel', {
  cause: new Error('Outer cause sentinel')
});
childProcess.spawnSync = () => ({error:failure});
`
      );
      const args =
        entry === 'verify.js' ? ['--node', 'diagnostic-node'] : ['--destination', path.join(directory, 'candidate')];
      const result = invoke(path.join(path.dirname(script), entry), args, process.env.npm_execpath, {
        NODE_OPTIONS: '--require=' + JSON.stringify(preload)
      });

      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      for (const diagnostic of [
        'Outer failure sentinel',
        'Primary failure sentinel',
        'Recovery failure sentinel',
        'Nested cause sentinel',
        'Outer cause sentinel',
        'committed: true',
        'retained archive sentinel',
        'recovery directory sentinel'
      ]) {
        assert.ok(result.stderr.includes(diagnostic), diagnostic + ' missing from CLI output: ' + result.stderr);
      }
    });
  });
}

for (const extension of ['.tgz', '.tgz.sha256']) {
  test('packing restores both previous files when replacing ' + extension + ' fails', () => {
    fixture((directory) => {
      const script = packFixture(directory);

      writePackBuild(directory);
      const checkPrevious = previousPack(directory);
      const destination = path.join(directory, 'candidate');
      const preload = path.join(directory, 'replacement-failure.cjs');

      fs.writeFileSync(
        preload,
        `
const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (path.dirname(from).endsWith(path.sep + 'output') && to === ${JSON.stringify(path.join(destination, 'release-fixture-1.0.0' + extension))}) {
    throw Error('Candidate replacement sentinel');
  }
  return rename(from, to);
};
`
      );
      const result = invoke(script, ['--destination', destination], process.env.npm_execpath, {
        NODE_OPTIONS: '--require=' + JSON.stringify(preload)
      });

      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /Candidate replacement sentinel/);
      checkPrevious();
    });
  });
}

test('packing retains recovery files and both diagnostics if replacement and restoration fail', () => {
  fixture((directory) => {
    const script = packFixture(directory);

    writePackBuild(directory);
    previousPack(directory);
    const destination = path.join(directory, 'candidate');
    const preload = path.join(directory, 'recovery-failure.cjs');

    fs.writeFileSync(
      preload,
      `
const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (path.dirname(to) === ${JSON.stringify(destination)}) {
    if (path.dirname(from).endsWith(path.sep + 'output') && to.endsWith('.sha256'))
      throw Error('Candidate replacement sentinel');
    if (path.dirname(from).endsWith(path.sep + 'previous'))
      throw Error('Candidate restoration sentinel');
  }
  return rename(from, to);
};
`
    );
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath, {
      NODE_OPTIONS: '--require=' + JSON.stringify(preload)
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Candidate recovery files retained at/);
    assert.match(result.stderr, /Candidate replacement sentinel/);
    assert.match(result.stderr, /Candidate restoration sentinel/);
    const [stage] = fs.readdirSync(destination);

    assert.ok(stage.startsWith('.pack-'));
    assert.ok(result.stderr.includes(path.join(destination, stage)));
    assert.equal(
      fs.readFileSync(path.join(destination, stage, 'previous/release-fixture-1.0.0.tgz'), 'utf8'),
      'previous candidate bytes'
    );
    assert.equal(fs.readdirSync(path.join(destination, stage, 'previous')).length, 2);
  });
});

test('packing reports a staging cleanup failure after installing the new candidate', () => {
  fixture((directory) => {
    const script = packFixture(directory);

    writePackBuild(directory);
    previousPack(directory);
    const destination = path.join(directory, 'candidate');
    const preload = path.join(directory, 'cleanup-failure.cjs');

    fs.writeFileSync(
      preload,
      `
const fs = require('node:fs');
const path = require('node:path');
const remove = fs.rmSync;
fs.rmSync = (target, options) => {
  if (path.dirname(target) === ${JSON.stringify(destination)} && path.basename(target).startsWith('.pack-'))
    throw Error('Staging cleanup sentinel');
  return remove(target, options);
};
`
    );
    const result = invoke(script, ['--destination', destination], process.env.npm_execpath, {
      NODE_OPTIONS: '--require=' + JSON.stringify(preload)
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Packing staging cleanup failed at/);
    assert.match(result.stderr, /Staging cleanup sentinel/);
    const tarball = path.join(destination, 'release-fixture-1.0.0.tgz');

    assert.ok(gunzipSync(fs.readFileSync(tarball)).includes(Buffer.from('module.exports = true;')));
    assert.equal(
      fs.readFileSync(tarball + '.sha256', 'utf8'),
      createHash('sha256').update(fs.readFileSync(tarball)).digest('hex') + '  release-fixture-1.0.0.tgz\n'
    );
  });
});

function verificationFixture(directory, commands) {
  const scripts = path.join(directory, 'scripts');

  fs.mkdirSync(scripts);
  for (const name of ['verify.js', 'release-tools.js']) {
    fs.copyFileSync(path.join(root, 'scripts', name), path.join(scripts, name));
  }

  // Only the old-runtime version probe is simulated; npm commands remain real
  // child processes so failure propagation and archive paths cross the OS boundary.
  const preload = path.join(directory, 'runtime.cjs');

  fs.writeFileSync(
    preload,
    `
const childProcess = require('node:child_process');
const spawn = childProcess.spawnSync;
childProcess.spawnSync = (command, args, options) => command === 'minimum-node-fixture'
  ? {status: 0, stdout: 'v8.0.0\\n'} : spawn(command, args, options);
`
  );
  const npm = path.join(directory, 'verify-npm.cjs');

  fs.writeFileSync(
    npm,
    `
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(commands)}, JSON.stringify(args) + '\\n');
if (args[1] === process.env.FAIL_COMMAND) {
  console.error('Verification child failure sentinel');
  process.exit(39);
}
if (args[1] === 'pack:package') {
  const destination = args[args.indexOf('--destination') + 1];
  fs.mkdirSync(destination, {recursive: true});
  const tarball = path.join(destination, 'candidate.tgz');
  fs.writeFileSync(tarball, 'candidate archive bytes');
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');
  fs.writeFileSync(tarball + '.sha256', sha256 + '  candidate.tgz\\n');
  console.log(JSON.stringify({tarball, sha256}));
}
if (args.includes('--tarball')) {
  const tarball = args[args.indexOf('--tarball') + 1];
  if (fs.readFileSync(tarball, 'utf8') !== 'candidate archive bytes') process.exit(40);
}
`
  );

  return (failure, candidateArgs = ['--destination', path.join(directory, 'output')]) =>
    spawnSync(
      process.execPath,
      [
        '--require',
        preload,
        path.join(scripts, 'verify.js'),
        '--node',
        'minimum-node-fixture',
        '--browser',
        ...candidateArgs
      ],
      {
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, npm_execpath: npm, FAIL_COMMAND: failure || '' }
      }
    );
}

test('the complete gate passes one candidate to artifact, memory, package and browser consumers', () => {
  fixture((directory, commands) => {
    const result = verificationFixture(directory, commands)();

    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = fs
      .readFileSync(commands, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.equal(calls.filter((args) => args[1] === 'pack:package').length, 1);
    assert.equal(
      calls.some((args) => args[1] === 'build'),
      false,
      'The packing command already owns the complete build'
    );
    const expected = path.join(directory, 'output', 'candidate.tgz');

    for (const command of ['test:types', 'test:artifacts', 'test:memory', 'test:package', 'test:browser']) {
      const args = calls.find((call) => call[1] === command);

      assert.equal(args[args.indexOf('--tarball') + 1], expected, command);
    }

    assert.ok(!calls.find((args) => args[1] === 'test:package').includes('--check-build'));
    assert.match(result.stdout, /Verified release candidate:/);
  });
});

test('a failing verification child prevents later consumer checks and success reporting', () => {
  fixture((directory, commands) => {
    const result = verificationFixture(directory, commands)('test:types');

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Verification child failure sentinel/);
    assert.doesNotMatch(result.stdout, /Verified release candidate:/);
    const calls = fs
      .readFileSync(commands, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.equal(
      calls.some((args) => args[1] === 'test:package' || args[1] === 'test:browser'),
      false
    );
  });
});

test('release verification rejects a newer runtime substituted for the declared minimum', () => {
  fixture((_directory, commands, npm) => {
    const result = invoke(path.join(root, 'scripts/verify.js'), ['--node', process.execPath], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Expected the declared minimum Node v8.0.0/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('a changed archive is rejected against its recorded digest before installation', () => {
  fixture((directory, commands, npm) => {
    const tarball = path.join(directory, 'changed.tgz');

    fs.writeFileSync(tarball, 'changed bytes');
    fs.writeFileSync(tarball + '.sha256', '0'.repeat(64) + '  changed.tgz\n');
    const result = invoke(path.join(root, 'scripts/test-package.js'), ['--tarball', tarball], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Tarball SHA-256 does not match/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('an explicitly empty tarball path fails instead of creating a new candidate', () => {
  fixture((_directory, commands, npm) => {
    const result = invoke(path.join(root, 'scripts/test-package.js'), ['--tarball', ''], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Tarball does not exist/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('supplied candidates run every verification gate without another build or pack', () => {
  fixture((directory, commands) => {
    const tarball = path.join(directory, 'supplied candidate.tgz');

    fs.writeFileSync(tarball, 'candidate archive bytes');
    const result = verificationFixture(directory, commands)(undefined, ['--tarball', tarball]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = fs
      .readFileSync(commands, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.deepEqual(
      calls.map((args) => args[1]),
      [
        'lint',
        'format:check',
        'test:docs',
        'coverage',
        'test:types',
        'test:build',
        'test:tooling',
        'test:artifacts',
        'test:release',
        'test:memory',
        'test:package',
        'test:browser'
      ]
    );
    for (const command of ['test:types', 'test:artifacts', 'test:memory', 'test:package', 'test:browser']) {
      const args = calls.find((call) => call[1] === command);

      assert.equal(args[args.indexOf('--tarball') + 1], tarball);
    }

    assert.ok(calls.find((args) => args[1] === 'test:package').includes('--check-build'));
    assert.equal(fs.readFileSync(tarball, 'utf8'), 'candidate archive bytes');
  });
});

test('verification rejects missing supplied candidates before probing runtimes or running gates', () => {
  fixture((directory, commands, npm) => {
    for (const tarball of [path.join(directory, 'missing.tgz'), '']) {
      const result = invoke(
        path.join(root, 'scripts/verify.js'),
        ['--node', 'missing-runtime-fixture', '--tarball', tarball],
        npm
      );

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Tarball does not exist/);
      assert.equal(fs.existsSync(commands), false);
    }
  });
});

test('verification rejects a destination combined with a supplied candidate', () => {
  fixture((directory, commands, npm) => {
    const result = invoke(
      path.join(root, 'scripts/verify.js'),
      ['--tarball', path.join(directory, 'candidate.tgz'), '--destination', directory],
      npm
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--tarball cannot be combined with --destination/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('memory verification rejects missing and empty supplied candidates before installation', () => {
  fixture((directory, commands, npm) => {
    for (const tarball of [path.join(directory, 'missing.tgz'), '']) {
      const result = invoke(path.join(root, 'scripts/test-memory.js'), ['--tarball', tarball], npm);

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Tarball does not exist/);
      assert.equal(fs.existsSync(commands), false);
    }
  });
});

test('memory verification rejects a recorded digest mismatch before installation', () => {
  fixture((directory, commands, npm) => {
    const tarball = path.join(directory, 'changed.tgz');

    fs.writeFileSync(tarball, 'changed candidate');
    fs.writeFileSync(tarball + '.sha256', '0'.repeat(64) + '  changed.tgz\n');
    const result = invoke(path.join(root, 'scripts/test-memory.js'), ['--tarball', tarball], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Tarball SHA-256 does not match/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test('memory verification retains installation failures instead of testing the checkout', () => {
  fixture((directory, commands, npm) => {
    const tarball = path.join(directory, 'candidate with spaces.tgz');

    fs.writeFileSync(tarball, 'memory candidate sentinel');
    const result = invoke(path.join(root, 'scripts/test-memory.js'), ['--tarball', tarball], npm);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Injected npm failure/);
    const calls = fs
      .readFileSync(commands, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'install');
    assert.equal(calls[0].at(-1), tarball);
  });
});

test('memory verification runs the installed candidate and propagates constrained-child failures', () => {
  fixture((directory) => {
    const source = path.join(directory, 'candidate');

    fs.mkdirSync(source);
    fs.writeFileSync(
      path.join(source, 'package.json'),
      JSON.stringify({ name: 'go-equality', version: '1.0.0', main: 'index.js' })
    );
    fs.writeFileSync(
      path.join(source, 'index.js'),
      `
function compare() { throw new Error('Candidate memory failure sentinel'); }
compare.create = () => compare;
module.exports = {isEqual: compare, isStrictEqual: compare, isLooseEqual: compare};
`
    );
    const packed = spawnSync(
      process.execPath,
      [process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', directory],
      { cwd: source, encoding: 'utf8', timeout: 30000 }
    );

    assert.equal(packed.status, 0, packed.stdout + packed.stderr);
    const tarball = path.join(directory, JSON.parse(packed.stdout)[0].filename);
    const before = fs.readFileSync(tarball);
    const digest = createHash('sha256').update(before).digest('hex');

    fs.writeFileSync(tarball + '.sha256', digest + '  ' + path.basename(tarball) + '\n');
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/test-memory.js'), '--tarball', tarball], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30000,
      // A candidate must take precedence over checkout-oriented diagnostics.
      env: {
        ...process.env,
        EQUALITY_ENTRY: path.join(directory, 'unavailable-diagnostic.js'),
        EQUALITY_FORMAT: 'global'
      }
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Constrained-heap comparison failed/);
    assert.match(result.stderr, /Candidate memory failure sentinel/);
    assert.deepEqual(fs.readFileSync(tarball), before);
  });
});

test('standalone memory diagnostics retain entry and global-format overrides', () => {
  fixture((directory, commands, npm) => {
    const entry = path.join(directory, 'diagnostic.js');

    fs.writeFileSync(
      entry,
      `
function compare() { throw new Error('Standalone memory diagnostic sentinel'); }
compare.create = () => compare;
this.goEquality = {isEqual: compare};
`
    );
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/test-memory.js')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, npm_execpath: npm, EQUALITY_ENTRY: entry, EQUALITY_FORMAT: 'global' }
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Standalone memory diagnostic sentinel/);
    assert.equal(fs.existsSync(commands), false);
  });
});

test(
  'browser reports cannot overwrite candidate archives, digests or source inputs',
  { skip: pythonAvailable ? false : 'Python is unavailable; browser input checks did not run.' },
  () => {
    const result = spawnSync(python, [path.join(root, 'test/release/test-browser.test.py')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30000
    });

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
);
