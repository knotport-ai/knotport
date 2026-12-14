const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join } = require('node:path')
const { test } = require('node:test')
const { verifyPackagedMacNodePtySpawnHelper } = require('./verify-packaged-macos-node-pty.cjs')

const packagePath = 'node_modules/node-pty'
const terminal = `${packagePath}/lib/unixTerminal.js`
const release = `${packagePath}/build/Release`
const slot = `${packagePath}/build/knotport-napi-darwin-arm64`

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'packaged-macos-node-pty-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const resources = join(root, 'bundle', 'Resources')
  write(resources, terminal, 'module.exports = {}\n')
  return { root, resources }
}

function write(root, path, bytes, mode) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes, { mode })
}

function machOHeader(filetype, cpu = 0x0100000c) {
  const bytes = Buffer.alloc(32)
  bytes.writeUInt32LE(0xfeedfacf, 0)
  bytes.writeUInt32LE(cpu, 4)
  bytes.writeUInt32LE(filetype, 12)
  return bytes
}

for (const layout of [release, slot, `${packagePath}/lib/prebuilds/darwin-arm64`]) {
  test(`accepts an executable helper beside the addon in ${layout}`, (t) => {
    const { resources } = fixture(t)
    write(resources, `${layout}/pty.node`, machOHeader(8))
    write(resources, `${layout}/spawn-helper`, machOHeader(2), 0o700)
    verifyPackagedMacNodePtySpawnHelper(resources, 'arm64')
  })
}

test('rejects a helper in a different directory from the addon', (t) => {
  const { resources } = fixture(t)
  write(resources, `${release}/pty.node`, machOHeader(8))
  write(resources, `${slot}/spawn-helper`, machOHeader(2), 0o700)
  assert.throws(
    () => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'),
    /Release.*spawn-helper/
  )
})

test('rejects a package that only contains the node-pty JavaScript entry', (t) => {
  const { resources } = fixture(t)
  assert.throws(
    () => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'),
    /Missing compatible packaged desktop node-pty addon/
  )
})

test('rejects a helper missing execute bits', (t) => {
  const { resources } = fixture(t)
  write(resources, `${release}/pty.node`, machOHeader(8))
  write(resources, `${release}/spawn-helper`, machOHeader(2), 0o600)
  assert.throws(() => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'), /non-executable/)
})

test('rejects a malformed or wrong-architecture helper', (t) => {
  const { resources } = fixture(t)
  write(resources, `${release}/pty.node`, machOHeader(8))
  write(resources, `${release}/spawn-helper`, Buffer.from([0]), 0o700)
  assert.throws(() => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'), /Truncated Mach-O/)
  write(resources, `${release}/spawn-helper`, machOHeader(2, 0x01000007), 0o700)
  assert.throws(
    () => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'),
    /Mach-O CPU mismatch/
  )
})

test('rejects a source-tree unixTerminal.js or spawn-helper', (t) => {
  const { root, resources } = fixture(t)
  rmSync(join(resources, terminal))
  write(root, terminal, 'module.exports = {}\n')
  assert.throws(() => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'), /unixTerminal\.js/)
  write(resources, terminal, 'module.exports = {}\n')
  write(resources, `${release}/pty.node`, machOHeader(8))
  write(root, 'spawn-helper', machOHeader(2), 0o700)
  symlinkSync(join(root, 'spawn-helper'), join(resources, release, 'spawn-helper'), 'file')
  assert.throws(() => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'), /spawn-helper/)
})

test('uses the preferred compatible slot without requiring unused fallback helpers', (t) => {
  const { resources } = fixture(t)
  write(resources, `${slot}/pty.node`, machOHeader(8))
  write(resources, `${slot}/spawn-helper`, machOHeader(2), 0o700)
  write(resources, `${release}/pty.node`, machOHeader(8))
  write(resources, `${release}/spawn-helper`, machOHeader(2), 0o600)
  verifyPackagedMacNodePtySpawnHelper(resources, 'arm64')
})

test('skips an incompatible addon, then checks the first compatible addon’s helper', (t) => {
  const { resources } = fixture(t)
  write(resources, `${slot}/pty.node`, machOHeader(8, 0x01000007))
  write(resources, `${release}/pty.node`, machOHeader(8))
  assert.throws(
    () => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'),
    /Release.*spawn-helper/
  )
  write(resources, `${release}/spawn-helper`, machOHeader(2), 0o700)
  verifyPackagedMacNodePtySpawnHelper(resources, 'arm64')
})

test('rejects an executable or an incompatible addon posing as the only addon', (t) => {
  const { resources } = fixture(t)
  write(resources, `${release}/spawn-helper`, machOHeader(2), 0o700)
  for (const invalid of [machOHeader(2), machOHeader(8, 0x01000007)]) {
    write(resources, `${release}/pty.node`, invalid)
    assert.throws(
      () => verifyPackagedMacNodePtySpawnHelper(resources, 'arm64'),
      /Missing compatible packaged desktop node-pty addon/
    )
  }
})
