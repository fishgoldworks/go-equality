'use strict';

const runCleanups = require('./cleanup');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const { describeTarball, run } = require('./release-tools');
const packPackage = require('./pack-package');
const root = path.resolve(__dirname, '..');
const { documentFiles, readDocuments, checkLinks } = require('../test/helpers/documentation');
const npm = process.env.npm_execpath;

if (!npm) {
  throw new Error('Run this script with npm run test:package.');
}

const { values } = parseArgs({
  options: { tarball: { type: 'string' }, node: { type: 'string' }, 'check-build': { type: 'boolean' } }
});
// Validate explicit input before any build, pack, installation or browser work.
const supplied = values.tarball !== undefined ? describeTarball(values.tarball) : null;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'go-equality-package-'));
let fixture;
const errors = [];

try {
  const candidate = supplied || packPackage(temp);

  console.log('Tarball: ' + candidate.tarball + '\nSHA-256: ' + candidate.sha256);
  fixture = require('./consumer-package')(candidate);
  const { consumer, entry } = fixture;

  if (values['check-build']) {
    process.stdout.write(run(process.execPath, ['scripts/build.js', '--check', entry], root));
  }

  const files = fs
    .readdirSync(entry, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => path.relative(entry, path.join(file.parentPath, file.name)).split(path.sep).join('/'));

  for (const file of files) {
    assert.match(
      file,
      /^(?:src\/[A-Za-z]+\.js|dist\/go-equality(?:\.min)?\.js(?:\.map)?|(?:index|isEqual|isStrictEqual|isLooseEqual)\.(?:js|mjs|d\.(?:ts|cts|mts))|package\.json|README\.md|docs\/(?:API|migration)\.md|LICENSE\.md|CHANGELOG\.md)$/
    );
  }

  for (const file of [
    'index.js',
    'index.d.ts',
    ...require('./package-layout').functionFiles,
    'package.json',
    ...documentFiles,
    'LICENSE.md',
    'CHANGELOG.md',
    'dist/go-equality.js',
    'dist/go-equality.js.map',
    'dist/go-equality.min.js',
    'dist/go-equality.min.js.map'
  ]) {
    assert.ok(files.includes(file), 'Missing required packaged file: ' + file);
  }

  const installedMetadata = JSON.parse(fs.readFileSync(path.join(entry, 'package.json'), 'utf8'));

  for (const key of ['private', 'scripts', 'devDependencies']) {
    assert.equal(installedMetadata[key], undefined, key + ' must not ship');
  }

  assert.deepEqual(installedMetadata, require('./package-layout').consumerManifest());
  assert.equal(installedMetadata.license, 'MIT');
  assert.equal(installedMetadata.engines.node, '>=8.0.0');
  assert.match(fs.readFileSync(path.join(entry, 'LICENSE.md'), 'utf8'), /Permission is hereby granted, free of charge/);
  require('./test-runtime')(consumer, values.node);

  assert.equal(installedMetadata.version, require('../package.json').version);
  for (const file of documentFiles) {
    assert.ok(
      fs.readFileSync(path.join(entry, file)).equals(fs.readFileSync(path.join(root, file))),
      'Packaged ' + file + ' must match the repository document byte-for-byte.'
    );
  }

  process.stdout.write(
    run(process.execPath, ['--test', path.join(root, 'test/package/docs.test.js')], root, {
      ...process.env,
      EQUALITY_PACKAGE_ROOT: entry
    })
  );
  checkLinks(entry, readDocuments(entry));
  require('./test-loaders')(path.join(entry, 'dist'));
  run(
    process.execPath,
    [
      '-e',
      "const assert=require('node:assert/strict');for(const file of ['go-equality.js','go-equality.min.js']){const api=require('go-equality/dist/'+file);assert.equal(api.isEqual({x:1},{x:1}),true);assert.equal(api.isEqual.strict,api.isStrictEqual);assert.equal(api.isEqual.loose,api.isLooseEqual);assert.equal(api.isEqual.custom(1,2,()=>true),true);assert.equal(api.isEqual.create(()=>undefined,{mode:'loose'})(1,'1'),true);}"
    ],
    consumer
  );
  const tests = fs
    .readdirSync(path.join(root, 'test'))
    .filter((name) => name.endsWith('.test.js'))
    .map((name) => 'test/' + name);
  const output = run(process.execPath, ['--test', '--test-reporter=tap', ...tests], root, {
    ...process.env,
    EQUALITY_ENTRY: entry,
    EQUALITY_FORMAT: 'commonjs'
  });

  console.log(
    output
      .split('\n')
      .filter((line) => /^# (tests|pass|fail|skipped|duration_ms)/.test(line))
      .join('\n')
  );
  assert.equal(describeTarball(candidate.tarball).sha256, candidate.sha256, 'Verified tarball changed during checks.');
  console.log(
    'Packed default/named imports, executed TypeScript CommonJS/ESM consumers and browser bundles passed; ' +
      files.length +
      ' allowlisted files.'
  );
} catch (error) {
  errors.push(error);
}

runCleanups([() => fixture?.cleanup(), () => fs.rmSync(temp, { recursive: true, force: true })], errors);
