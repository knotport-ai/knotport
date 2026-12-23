const { closeSync, openSync, readSync, readdirSync } = require('node:fs')
const { join, relative } = require('node:path')

const ELF_X64 = 0x3e
const MACH_O_MAGICS = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe'])

/** Sorted, because directory order differs between file systems and runtimes. */
function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

/** Reads the file's magic, whatever its name: 'elf-x64', another platform's format, or null. */
function binaryFormat(file) {
  const descriptor = openSync(file, 'r')
  try {
    const header = Buffer.alloc(20)
    const length = readSync(descriptor, header, 0, 20, 0)
    if (length >= 20 && header.toString('latin1', 0, 4) === '\x7fELF') {
      return header[4] === 2 && header[5] === 1 && header.readUInt16LE(18) === ELF_X64
        ? 'elf-x64'
        : 'a non-x64 ELF'
    }
    if (length >= 4 && MACH_O_MAGICS.has(header.toString('hex', 0, 4))) {
      return 'a macOS binary'
    }
    return length >= 2 && header.toString('latin1', 0, 2) === 'MZ' ? 'a Windows binary' : null
  } finally {
    closeSync(descriptor)
  }
}

/** Every x64 ELF under the directory; throws when another platform's binary is among the files. */
function assertOnlyLinuxX64Binaries(directory) {
  const binaries = []
  const foreign = []
  for (const file of listFiles(directory)) {
    const format = binaryFormat(file)
    if (format === 'elf-x64') {
      binaries.push(file)
    } else if (format) {
      foreign.push(`${relative(directory, file)} is ${format}`)
    }
  }
  if (foreign.length > 0) {
    throw new Error(`The Linux x64 package ships foreign binaries:\n  ${foreign.join('\n  ')}`)
  }
  return binaries
}

module.exports = { assertOnlyLinuxX64Binaries }
