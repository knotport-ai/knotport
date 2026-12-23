const { execFileSync } = require('node:child_process')
const { lstatSync, realpathSync } = require('node:fs')
const { join } = require('node:path')

const RUST_HELPERS = {
  'knotport-sidecar': 'native/knotport-sidecar',
  'knotport-terminal-host': 'native/knotport-terminal-host',
  'knotportd-rs': 'native/knotportd-rs',
  'knotport-guard': 'crates/knotport-guard'
}

function nativeRuntimeFiles(platform, arch) {
  const suffix = platform === 'win32' ? '.exe' : ''
  return [
    [`journal-file-lock${suffix}`, `native/journal-file-lock/.build/${arch}`],
    ...Object.entries(RUST_HELPERS)
      // The Windows package ships no guard; its agents run without the workspace sandbox.
      .filter(([name]) => name !== 'knotport-guard' || platform !== 'win32')
      .map(([name, crate]) => [`${name}${suffix}`, `${crate}/.build/${platform}-${arch}`])
  ]
}

function nativeRuntimeResources(platform) {
  return nativeRuntimeFiles(platform, '${arch}').map(([name, from]) => ({
    from,
    to: 'bin',
    filter: [name]
  }))
}

function verifyPackagedNativeRuntime(resourcesDir, platform, { verifySignature = true } = {}) {
  if (!lstatSync(resourcesDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(
      `Packaged native runtime requires a regular resources directory: ${resourcesDir}`
    )
  }
  const binDir = join(realpathSync(resourcesDir), 'bin')
  const directory = lstatSync(binDir, { throwIfNoEntry: false })
  if (!directory?.isDirectory()) {
    throw new Error(`Packaged native runtime requires a regular bin directory: ${binDir}`)
  }
  const helperPaths = nativeRuntimeFiles(platform).map(([name]) => join(binDir, name))
  const cliNames = { darwin: ['knotport'], linux: ['knotport-ide'] }[platform] ?? []
  const cli = cliNames.map((name) => join(binDir, name))
  for (const file of [...helperPaths, ...cli]) {
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) {
      throw new Error(`Missing required packaged binary: ${file}`)
    }
    if (!stat.isFile()) {
      throw new Error(`Required packaged binary must be a regular file: ${file}`)
    }
    if (platform !== 'win32' && (stat.mode & 0o111) === 0) {
      throw new Error(`Required packaged binary is not executable: ${file}`)
    }
  }
  if (platform === 'darwin' && verifySignature) {
    // The outer bundle seal covers the shell launcher; Mach-O helpers have their own signatures.
    for (const file of helperPaths) {
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', file], { stdio: 'inherit' })
    }
  }
  if (platform === 'darwin' && process.platform === 'darwin') {
    const reply = execFileSync(join(binDir, 'knotportd-rs'), ['resources', '--capabilities'], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 4096
    })
    const capabilities = JSON.parse(reply)
    if (capabilities.v !== 1 || capabilities.resourceTelemetry !== 'supported') {
      throw new Error('Packaged knotportd-rs lacks resource telemetry v1')
    }
  }
  return helperPaths
}

module.exports = { nativeRuntimeFiles, nativeRuntimeResources, verifyPackagedNativeRuntime }
