'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { gunzipSync } = require('node:zlib');
const root = path.resolve(__dirname, '..');

function run(command, args, cwd = root, env = process.env, inherit = false) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: inherit ? 'inherit' : 'pipe'
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(
      'Command failed (' +
        (result.signal || result.status) +
        '): ' +
        command +
        '\n' +
        (result.stdout || '') +
        (result.stderr || '')
    );
  }

  return result.stdout;
}

function runNpm(args, inherit = false) {
  if (!process.env.npm_execpath) {
    throw new Error('Run this command through npm.');
  }

  return run(process.execPath, [process.env.npm_execpath, ...args], root, process.env, inherit);
}

function describeTarball(filename, checkRecordedDigest = true) {
  const tarball = path.resolve(filename);

  if (!fs.existsSync(tarball) || !fs.statSync(tarball).isFile()) {
    throw new Error('Tarball does not exist: ' + tarball);
  }

  const sha256 = createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');

  if (checkRecordedDigest && fs.existsSync(tarball + '.sha256')) {
    const recorded = fs
      .readFileSync(tarball + '.sha256', 'utf8')
      .trim()
      .split(/\s+/)[0];

    if (recorded !== sha256) {
      throw new Error('Tarball SHA-256 does not match its recorded digest: ' + tarball);
    }
  }

  return { tarball, sha256 };
}

function validatePackedArchive(filename, report, metadata) {
  let tar;

  try {
    tar = gunzipSync(fs.readFileSync(filename));
  } catch (error) {
    throw new Error('Packed archive is not valid gzip: ' + filename, { cause: error });
  }

  function invalid(reason, cause) {
    throw new Error('Packed archive is not a valid npm tarball: ' + reason, { cause });
  }

  function octal(header, offset, length) {
    const bytes = header.subarray(offset, offset + length);

    if (bytes.some((byte) => byte > 127)) {
      invalid('non-ASCII numeric header');
    }

    const text = bytes.toString('ascii').replace(/\0.*$/, '').trim();

    if (!/^[0-7]+$/.test(text)) {
      invalid('invalid numeric header');
    }

    const value = Number.parseInt(text, 8);

    if (!Number.isSafeInteger(value)) {
      invalid('oversized entry');
    }

    return value;
  }

  if (tar.length < 1024 || tar.length % 512 !== 0) {
    invalid('incomplete blocks');
  }

  const paths = new Set();
  const files = new Map();
  const ustar = Buffer.from('ustar\0' + '00');
  let manifest;
  let ended = false;

  for (let offset = 0; offset < tar.length;) {
    const header = tar.subarray(offset, offset + 512);

    if (header.every((byte) => byte === 0)) {
      if (tar.length - offset < 1024 || !tar.subarray(offset).every((byte) => byte === 0)) {
        invalid('invalid end blocks');
      }

      ended = true;
      break;
    }

    let checksum = 0;

    for (let index = 0; index < 512; index++) {
      checksum += index >= 148 && index < 156 ? 32 : header[index];
    }

    // npm reads past the checksum field if it lacks a numeric terminator.
    if (!header.subarray(148, 156).includes(0) && header[155] !== 32) {
      invalid('unterminated header checksum');
    }

    if (checksum !== octal(header, 148, 8)) {
      invalid('header checksum mismatch');
    }

    const size = octal(header, 124, 12);
    const data = offset + 512;
    const next = data + Math.ceil(size / 512) * 512;

    if (next > tar.length) {
      invalid('truncated entry');
    }

    const text = (start, length) =>
      header
        .subarray(start, start + length)
        .toString('utf8')
        .replace(/\0.*$/, '');
    const prefix = header.subarray(257, 265).equals(ustar) ? text(345, header[475] === 0 ? 130 : 155) : '';
    const name = (prefix ? prefix + '/' : '') + text(0, 100);
    const directory = header[156] === 53;
    const canonical = directory ? name.replace(/\/$/, '') : name;

    if (
      (!directory && header[156] !== 0 && header[156] !== 48) ||
      (directory && size !== 0) ||
      (!canonical.startsWith('package/') && canonical !== 'package')
    ) {
      invalid('unsupported entry: ' + name);
    }

    if (canonical.includes('\\') || canonical.split('/').some((part) => !part || part === '.' || part === '..')) {
      invalid('invalid path: ' + name);
    }

    if (paths.has(canonical)) {
      invalid('duplicate entry: ' + name);
    }

    paths.add(canonical);
    if (!directory) {
      const relative = canonical.slice('package/'.length);

      if (!relative) {
        invalid('empty file path');
      }

      files.set(relative, size);
      if (relative === 'package.json') {
        try {
          manifest = JSON.parse(tar.subarray(data, data + size).toString('utf8'));
        } catch (error) {
          invalid('invalid package.json', error);
        }
      }
    }

    offset = next;
  }

  if (!ended) {
    invalid('missing end blocks');
  }

  for (const name of paths) {
    for (let parent = path.posix.dirname(name); parent.startsWith('package/'); parent = path.posix.dirname(parent)) {
      if (files.has(parent.slice('package/'.length))) {
        invalid('file used as directory: ' + parent);
      }
    }
  }

  if (!manifest || manifest.name !== metadata.name || manifest.version !== metadata.version) {
    invalid('package identity mismatch');
  }

  if (report.name !== metadata.name || report.version !== metadata.version || !Array.isArray(report.files)) {
    invalid('npm report identity or inventory mismatch');
  }

  const expected = new Map();

  for (const file of report.files) {
    if (
      !file ||
      typeof file.path !== 'string' ||
      expected.has(file.path) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0
    ) {
      invalid('invalid npm file report');
    }

    expected.set(file.path, file.size);
  }

  if (files.size !== expected.size || [...files].some(([name, size]) => expected.get(name) !== size)) {
    invalid('inventory differs from npm report');
  }
}

module.exports = { describeTarball, run, runNpm, validatePackedArchive };
