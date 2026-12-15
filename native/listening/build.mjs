import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'

const src = import.meta.dirname
const stage = join(src, '.build')
const runtime = join(process.cwd(), 'out/main/listening-runtime')
const lock = readFileSync(join(src, 'dependencies.lock'), 'utf8')
const manifest = join(stage, 'package-lock.json')
mkdirSync(stage, { recursive: true })
mkdirSync(runtime, { recursive: true })
const command = (bin, args) => execFileSync(bin, args, { cwd: stage, stdio: 'inherit' })
const modules = join(stage, 'node_modules')
const sherpa = `sherpa-onnx-darwin-${process.arch}`
if (
  !existsSync(join(modules, sherpa, 'sherpa-onnx.node')) ||
  !existsSync(manifest) ||
  readFileSync(manifest, 'utf8') !== lock
) {
  writeFileSync(manifest, lock)
  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify({ private: true, ...JSON.parse(lock).packages[''] })
  )
  command('npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline'])
}
for (const file of ['features.ts', 'suppression.ts', 'speech.ts']) {
  cpSync(join(src, file), join(stage, file))
}
cpSync('src/shared/speech/listening-protocol.ts', join(stage, 'listening-protocol.ts'))
command(join(modules, '.bin/tsc'), [
  '--strict',
  '--noEmit',
  '--skipLibCheck',
  '--target',
  'es2022',
  '--module',
  'commonjs',
  'speech.ts'
])
// Both runtime bindings resolve native libraries relative to the JS entry.
await build({
  entryPoints: [join(stage, 'speech.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: join(runtime, 'js/speech.cjs'),
  external: ['*.node']
})
const binding = `bin/napi-v6/darwin/${process.arch}`
cpSync(join(modules, 'onnxruntime-node', binding), join(runtime, binding), { recursive: true })
for (const file of readdirSync(join(modules, sherpa)).filter((f) => /\.(node|dylib)$/.test(f))) {
  cpSync(join(modules, sherpa, file), join(runtime, sherpa, file))
}
const swift = readdirSync(src)
  .filter((f) => f.endsWith('.swift'))
  .map((f) => join(src, f))
command('/usr/bin/swiftc', [
  '-O',
  '-target',
  `${process.arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos14.2`,
  ...swift,
  // Mark the CLI as background-only before NSWorkspace can register it with Launch Services.
  '-Xlinker',
  '-sectcreate',
  '-Xlinker',
  '__TEXT',
  '-Xlinker',
  '__info_plist',
  '-Xlinker',
  join(src, 'Capture-Info.plist'),
  '-o',
  join(runtime, 'listening-capture')
])
