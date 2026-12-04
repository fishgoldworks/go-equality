'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { minify_sync: minifyJavaScript } = require('terser');
const acorn = require('acorn');
const { SourceMapGenerator } = require('@jridgewell/source-map');
const {
  root,
  packageRoot: destination,
  consumerFiles,
  consumerManifest,
  writeFunctionEntries
} = require('./package-layout');
const metadata = require('../package.json');
const license = fs.readFileSync(path.join(root, 'LICENSE.md'), 'utf8').replace(/\r\n/g, '\n').trim();
const banner = `/*! go-equality v${metadata.version} | ${metadata.license}\n\n${license}\n*/`;
const parse = (text, options) => acorn.parse(text, { ecmaVersion: 2017, sourceType: 'script', ...options });

function walk(node, visit) {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (node.type) {
    visit(node);
  }

  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      child.forEach((item) => walk(item, visit));
    } else if (child && typeof child === 'object') {
      walk(child, visit);
    }
  }
}

function mapModule(positions, module, offset) {
  let shift = offset;
  let replacementIndex = 0;

  for (const token of module.tokens) {
    let replacement = module.replacements[replacementIndex];

    while (replacement && token.start >= replacement.end) {
      shift += replacement.text.length - (replacement.end - replacement.start);
      replacement = module.replacements[++replacementIndex];
    }

    // The generated require call maps to the original call's first token.
    if (token.type !== acorn.tokTypes.eof && (!replacement || token.start <= replacement.start)) {
      positions.set(token.start + shift, { original: token.loc.start, source: module.name });
    }
  }
}

function bundle(output) {
  const ids = new Map();
  const modules = [];
  const moduleHeader = 'function(module, exports, __require) {\n';

  function add(file) {
    file = path.resolve(file);
    if (ids.has(file)) {
      return ids.get(file);
    }

    const id = modules.length;

    ids.set(file, id);
    modules.push(null);
    const source = fs.readFileSync(file, 'utf8');
    const tokens = [];
    const replacements = [];

    walk(parse(source, { locations: true, onToken: tokens }), (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require') {
        return;
      }

      const specifier = node.arguments[0]?.value;

      if (node.arguments.length !== 1 || typeof specifier !== 'string' || !specifier.startsWith('./')) {
        throw new Error('Build accepts static local requires only: ' + file);
      }

      const target = require.resolve(path.resolve(path.dirname(file), specifier));

      replacements.push({ start: node.start, end: node.end, text: '__require(' + add(target) + ')' });
    });
    replacements.sort((a, b) => a.start - b.start);
    let rewritten = source;

    for (const { start, end, text } of replacements.toReversed()) {
      rewritten = rewritten.slice(0, start) + text + rewritten.slice(end);
    }

    modules[id] = {
      name: path.relative(path.join(root, 'dist'), file).split(path.sep).join('/'),
      source,
      tokens,
      replacements,
      text: moduleHeader + rewritten + '\n}'
    };

    return id;
  }

  add(path.join(root, 'index.js'));
  const header =
    banner +
    `
(function (root, factory) {
  if (typeof module === 'object' && module !== null && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.goEquality = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const modules = [
`;
  const moduleSeparator = ',\n';
  const text =
    header +
    modules.map((module) => module.text).join(moduleSeparator) +
    `
  ];
  const cache = Object.create(null);
  function __require(id) {
    if (cache[id]) return cache[id].exports;
    const module = { exports: {} };
    cache[id] = module;
    modules[id](module, module.exports, __require);
    return module.exports;
  }
  return __require(0);
});
`;
  const map = new SourceMapGenerator({ file: 'go-equality.js' });
  const positions = new Map();
  let offset = header.length;

  for (const module of modules) {
    map.setSourceContent(module.name, module.source);
    mapModule(positions, module, offset + moduleHeader.length);
    offset += module.text.length + moduleSeparator.length;
  }

  parse(text, {
    locations: true,
    onToken(token) {
      const mapping = positions.get(token.start);

      if (mapping) {
        map.addMapping({ generated: token.loc.start, ...mapping });
      }
    }
  });
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'go-equality.js'), text + '//# sourceMappingURL=go-equality.js.map\n');
  fs.writeFileSync(path.join(output, 'go-equality.js.map'), map.toString() + '\n');
}

function minify(output) {
  const text = fs.readFileSync(path.join(output, 'go-equality.js'), 'utf8');
  const { code, map } = minifyJavaScript(
    { 'go-equality.js': text },
    {
      ecma: 2017,
      compress: {
        // Preserve document.all's typeof/undefined distinction and loose equality.
        comparisons: false,
        typeofs: false,
        // Getters and proxy traps are observable parts of the comparison contract.
        pure_getters: false
      },
      mangle: { properties: false },
      keep_fnames: true,
      keep_classnames: true,
      format: { comments: false, preamble: banner, beautify: false },
      sourceMap: {
        content: fs.readFileSync(path.join(output, 'go-equality.js.map'), 'utf8'),
        filename: 'go-equality.min.js',
        url: 'go-equality.min.js.map',
        includeSources: true
      }
    }
  );

  parse(code);
  fs.writeFileSync(path.join(output, 'go-equality.min.js'), code + '\n');
  fs.writeFileSync(path.join(output, 'go-equality.min.js.map'), map + '\n');
}

function replaceDistribution(temporary) {
  const previous = temporary + '-previous';
  let hadPrevious = false;

  try {
    fs.renameSync(destination, previous);
    hadPrevious = true;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  try {
    fs.renameSync(temporary, destination);
  } catch (error) {
    if (hadPrevious) {
      try {
        fs.renameSync(previous, destination);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          'Build replacement and rollback failed; previous distribution retained at ' + previous,
          { cause: restoreError }
        );
      }
    }

    throw error;
  }

  if (hadPrevious) {
    try {
      fs.rmSync(previous, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new Error(
        'New distribution is active at ' +
          destination +
          '; cleanup of previous distribution failed at ' +
          previous +
          '; any remaining backup may be incomplete',
        { cause: cleanupError }
      );
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  const check = args[0] === '--check';

  if (args.length && (!check || args.length > 2 || args[1]?.trim() === '')) {
    throw Error('Usage: node scripts/build.js [--check [directory]]');
  }

  require('node:child_process').execFileSync(
    process.execPath,
    [path.join(__dirname, 'docs.js'), ...(check ? ['--check'] : [])],
    { stdio: 'inherit' }
  );
  const temporary = fs.mkdtempSync(path.join(root, '.go-equality-build-'));
  let buildError;
  let buildFailed = false;

  try {
    for (const file of consumerFiles) {
      fs.mkdirSync(path.dirname(path.join(temporary, file)), { recursive: true });
      fs.copyFileSync(path.join(root, file), path.join(temporary, file));
    }

    fs.mkdirSync(path.join(temporary, 'src'));
    for (const file of fs.readdirSync(path.join(root, 'src'), { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.js')) {
        fs.copyFileSync(path.join(root, 'src', file.name), path.join(temporary, 'src', file.name));
      }
    }

    writeFunctionEntries(temporary);
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify(consumerManifest(), null, 2) + '\n');
    const bundles = path.join(temporary, 'dist');

    bundle(bundles);
    minify(bundles);
    require('./test-loaders')(bundles);
    const api = require(path.join(temporary, 'index.js'));

    require('node:assert/strict').deepEqual(Object.keys(api).sort(), Object.keys(require('../index.js')).sort());
    if (check) {
      require('./compare-distribution')(path.resolve(args[1] ?? destination), temporary);
      console.log('Distribution matches the checked build byte for byte.');
    } else {
      replaceDistribution(temporary);
      console.log('Built complete distribution successfully.');
    }
  } catch (error) {
    buildError = error;
    buildFailed = true;
  }

  try {
    fs.rmSync(temporary, { recursive: true, force: true });
  } catch (cleanupError) {
    if (buildFailed) {
      throw new AggregateError(
        [buildError, cleanupError],
        (buildError?.message ?? String(buildError)) + '; cleanup also failed at ' + temporary,
        { cause: cleanupError }
      );
    }

    throw cleanupError;
  }

  if (buildFailed) {
    throw buildError;
  }
}

main();
