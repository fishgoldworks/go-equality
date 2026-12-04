'use strict';

const fs = require('node:fs');
const path = require('node:path');

module.exports = function assertCoverageInventory(report, root) {
  const start = report.lastIndexOf('\n# start of coverage report');
  const end = report.indexOf('\n# end of coverage report', start + 1);

  if (start < 0 || end < 0) {
    throw Error('Missing or malformed coverage report.');
  }

  const covered = new Set();
  const directories = [];

  for (const line of report.slice(start, end).split(/\r?\n/)) {
    const row = /^#( +)([^|]+?)\s+\|/.exec(line);

    if (!row) {
      continue;
    }

    const [, indent, label] = row;
    const name = label.trim();

    if (name === 'file' || name === 'all files') {
      continue;
    }

    const depth = indent.length;

    while (directories.length && directories.at(-1).depth >= depth) {
      directories.pop();
    }

    if (/^\s*\|\s*\|/.test(line.slice(row[0].length))) {
      directories.push({ name, depth });
    } else if (/\|\s*\d+\.\d+\s*\|\s*\d+\.\d+\s*\|\s*\d+\.\d+\s*\|/.test(line)) {
      covered.add([...directories.map((directory) => directory.name), name].join('/'));
    }
  }

  const sources = fs
    .readdirSync(path.join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name))
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep))
    .filter((parts) => !parts.slice(0, -1).some((part) => part === 'temp' || part === '.tmp'))
    .map((parts) => parts.join('/'));

  for (const file of ['index.js', ...sources.sort()]) {
    if (!covered.has(file)) {
      throw Error('Missing source coverage entry: ' + file);
    }
  }
};
