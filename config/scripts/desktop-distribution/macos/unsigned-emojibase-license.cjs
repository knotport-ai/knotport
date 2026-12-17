const { createHash } = require('node:crypto')
const { lstatSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

// Exact package/LICENSE from the lockfile's emojibase-data@17.0.0 tarball.
const file = 'resources/licenses/emojibase-data/LICENSE'
const sha256 = '5c4e1582dcae9429a5d00ec0a64185c3a711f9757b2308fdf275d90b120f6149'

function verify(root) {
  const path = join(root, file)
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Missing or non-regular emojibase-data license: ${file}`)
  }
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha256) {
    throw new Error(`Unexpected emojibase-data license checksum: ${file}`)
  }
}

module.exports = { file, verify }
