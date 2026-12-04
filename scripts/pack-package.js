'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { describeTarball, runNpm, validatePackedArchive } = require('./release-tools');

function isWithin(parent, child) {
  const relative = path.relative(parent, child);

  return !relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function physicalPath(filename) {
  try {
    return fs.realpathSync(filename);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }

    // A new descendant is valid, but an existing broken alias is not.
    try {
      fs.lstatSync(filename);
    } catch (missing) {
      if (missing.code !== 'ENOENT') {
        throw missing;
      }

      const parent = path.dirname(filename);

      if (parent !== filename) {
        return path.join(physicalPath(parent), path.basename(filename));
      }
    }

    throw error;
  }
}

function packPackage(destination) {
  const { packageRoot } = require('./package-layout');

  destination = path.resolve(destination);

  if (isWithin(packageRoot, destination) || isWithin(physicalPath(packageRoot), physicalPath(destination))) {
    throw new Error('Tarball destinations must stay outside package/.');
  }

  runNpm(['run', 'build'], true);
  fs.mkdirSync(destination, { recursive: true });
  const stage = fs.mkdtempSync(path.join(destination, '.pack-'));
  const output = path.join(stage, 'output');
  const backup = path.join(stage, 'previous');
  const saved = [];
  const installed = [];
  let keepRecoveryFiles = false;
  let failure;
  let candidate;

  try {
    fs.mkdirSync(output);
    fs.mkdirSync(backup);
    // npm can report a filename without writing it when dry-run is inherited.
    // Require a new archive even when the destination already has a candidate.
    const reports = JSON.parse(
      runNpm(['pack', packageRoot, '--json', '--ignore-scripts', '--dry-run=false', '--pack-destination', output])
    );
    const filename = reports[0]?.filename;

    if (
      !Array.isArray(reports) ||
      reports.length !== 1 ||
      typeof filename !== 'string' ||
      !filename.endsWith('.tgz') ||
      path.posix.basename(filename) !== filename ||
      path.win32.basename(filename) !== filename
    ) {
      throw new Error('Unexpected npm tarball output.');
    }

    const staged = describeTarball(path.join(output, filename), false);

    if (!fs.lstatSync(staged.tarball).isFile()) {
      throw new Error('Packed archive is not a regular file: ' + staged.tarball);
    }

    validatePackedArchive(staged.tarball, reports[0], require('../package.json'));
    fs.writeFileSync(staged.tarball + '.sha256', staged.sha256 + '  ' + filename + '\n');

    // Replacing two files is not atomic. Back up both and restore them if an
    // ordinary filesystem failure interrupts installation of the new pair.
    const names = [filename, filename + '.sha256'];

    for (const name of names) {
      const target = path.join(destination, name);
      let stat;

      try {
        stat = fs.lstatSync(target);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      }

      if (stat) {
        if (!stat.isFile()) {
          throw new Error('Candidate target is not a regular file: ' + target);
        }

        fs.renameSync(target, path.join(backup, name));
        saved.push(name);
      }
    }

    for (const name of names) {
      fs.renameSync(path.join(output, name), path.join(destination, name));
      installed.push(name);
    }

    candidate = { tarball: path.join(destination, filename), sha256: staged.sha256 };
  } catch (error) {
    failure = error;
    const recoveryErrors = [];

    for (const name of installed.reverse()) {
      try {
        fs.unlinkSync(path.join(destination, name));
      } catch (rollbackError) {
        recoveryErrors.push(rollbackError);
      }
    }

    for (const name of saved.reverse()) {
      try {
        fs.renameSync(path.join(backup, name), path.join(destination, name));
      } catch (rollbackError) {
        recoveryErrors.push(rollbackError);
      }
    }

    if (recoveryErrors.length) {
      keepRecoveryFiles = true;
      failure = new AggregateError([error, ...recoveryErrors], 'Candidate recovery files retained at ' + stage);
    }
  }

  if (!keepRecoveryFiles) {
    try {
      fs.rmSync(stage, { recursive: true, force: true });
    } catch (error) {
      failure = failure
        ? new AggregateError([failure, error], 'Packing and staging cleanup failed at ' + stage)
        : new Error('Packing staging cleanup failed at ' + stage, { cause: error });
    }
  }

  if (failure) {
    throw failure;
  }

  return candidate;
}

if (require.main === module) {
  const { values } = parseArgs({ options: { destination: { type: 'string' } } });
  const destination = values.destination
    ? path.resolve(values.destination)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'go-equality-candidate-'));

  console.log(JSON.stringify(packPackage(destination)));
}

module.exports = packPackage;
