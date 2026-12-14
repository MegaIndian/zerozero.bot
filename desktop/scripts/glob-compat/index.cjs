// asar 3 promisifies glob.glob, and rimraf 2 calls glob directly. Keep their
// callback interface while using the patched glob implementation.
const modern = require('glob-modern');
const { callbackify } = require('node:util');
// asar builds its glob from a native directory path, including Windows separators.
const optionsFor = (options) => ({ windowsPathsNoEscape: process.platform === 'win32', ...options });
const glob = callbackify((pattern, options) => modern.glob(pattern, optionsFor(options)));
const sync = (pattern, options) => modern.globSync(pattern, optionsFor(options));
const hasMagic = (pattern, options) => modern.hasMagic(pattern, optionsFor(options));
module.exports = Object.assign(glob, { glob, sync, hasMagic });
