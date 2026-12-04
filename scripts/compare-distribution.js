'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function filesIn(directory) {
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => {
      assert.ok(entry.isFile() || entry.isDirectory(), 'Unsupported distribution entry: ' + entry.name);

      return entry.isFile();
    })
    .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)))
    .sort();
}

module.exports = function compareDistribution(actual, expected) {
  const files = filesIn(actual);

  assert.deepEqual(files, filesIn(expected), 'Distribution file inventory differs from the checked build.');
  for (const file of files) {
    assert.ok(
      fs.readFileSync(path.join(actual, file)).equals(fs.readFileSync(path.join(expected, file))),
      'Distribution differs from the checked build: ' + file
    );
  }
};
