'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { describeTarball, run } = require('./release-tools');
const root = path.resolve(__dirname, '..');

function checkConsumerRuntime(consumer, selectedNode) {
  fs.copyFileSync(path.join(root, 'test/package/fixtures/consumer.js'), path.join(consumer, 'compatibility.js'));
  for (const file of ['subpaths.js', 'subpaths.mjs']) {
    fs.copyFileSync(
      path.join(root, 'test/package/fixtures', file + (file.endsWith('.mjs') ? '.txt' : '')),
      path.join(consumer, file)
    );
  }

  const runtimes = [...new Set([process.execPath, ...(selectedNode ? [selectedNode] : [])])];
  const esmRuntimes = [];

  for (const runtime of runtimes) {
    const version = run(runtime, ['--version'], consumer).trim();

    if (require('./runtime-support')(version)) {
      esmRuntimes.push(runtime);
    }

    console.log('Installed consumer runtime: ' + version);
    process.stdout.write(run(runtime, ['subpaths.js'], consumer));
    process.stdout.write(run(runtime, ['compatibility.js'], consumer));
    require('./consumer-optional')(consumer, runtime, require('./runtime-support')(version));
  }

  const code =
    "const assert=require('node:assert/strict');const api=require('go-equality');assert.deepEqual(Object.keys(api).sort(),['isEqual','isLooseEqual','isStrictEqual']);assert.equal(api.isEqual(new Set([{x:1}]),new Set([{x:1}])),true);assert.equal(api.isLooseEqual(1,'1'),true);assert.equal(api.isStrictEqual(1,Object(1)),false);assert.equal(api.isEqual.strict,api.isStrictEqual);assert.equal(api.isEqual.loose,api.isLooseEqual);assert.equal(api.isEqual.custom('A','a',(a,b)=>typeof a==='string'&&typeof b==='string'?a.toLowerCase()===b.toLowerCase():undefined),true);assert.equal(api.isEqual.create(()=>undefined,{mode:'loose'})(1,'1'),true);";

  run(process.execPath, ['-e', code], consumer);
  fs.writeFileSync(
    path.join(consumer, 'esm-import.mjs'),
    "import Eq,{isEqual,isLooseEqual,isStrictEqual} from 'go-equality';import {createRequire} from 'module';const common=createRequire(import.meta.url)('go-equality');if(Eq!==common||Eq.isEqual!==isEqual||Eq.isLooseEqual!==isLooseEqual||Eq.isStrictEqual!==isStrictEqual)throw Error('Default import API mismatch');if(!isEqual({a:1},{a:1})||!isLooseEqual(1,'1')||isStrictEqual(1,Object(1)))throw Error('ESM import failed');if(isEqual.strict!==isStrictEqual||isEqual.loose!==isLooseEqual||!isEqual.custom(1,2,()=>true)||!isEqual.create(()=>undefined,{mode:'loose'})(1,'1'))throw Error('ESM attached API failed');"
  );
  for (const runtime of esmRuntimes) {
    process.stdout.write(run(runtime, ['subpaths.mjs'], consumer));
    run(runtime, ['esm-import.mjs'], consumer);
  }

  require('./consumer-types')(consumer, runtimes, esmRuntimes);
}

if (require.main === module) {
  const { values } = parseArgs({ options: { tarball: { type: 'string' }, node: { type: 'string' } } });

  assert.ok(values.tarball !== undefined, 'Usage: npm run test:runtime -- --tarball <file> [--node <executable>]');
  const candidate = describeTarball(values.tarball);
  const fixture = require('./consumer-package')(candidate);
  const errors = [];

  try {
    checkConsumerRuntime(fixture.consumer, values.node);
    assert.equal(
      describeTarball(candidate.tarball).sha256,
      candidate.sha256,
      'Verified tarball changed during checks.'
    );
  } catch (error) {
    errors.push(error);
  }

  require('./cleanup')([fixture.cleanup], errors);
}

module.exports = checkConsumerRuntime;
