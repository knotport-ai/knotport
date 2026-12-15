// One-step install of a Knotport cloud gateway: builds the Linux server package in a container,
// uploads it over SSH (or gcloud with IAP), installs it as a user service, publishes it, and
// prints what the phone and this computer need to use it.
//
//   pnpm install:cloud-gateway -- --gcloud-instance <name> --tailscale-funnel 10000 --link
//   pnpm install:cloud-gateway -- --ssh user@host --address wss://gateway.example.com
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const HERE = import.meta.dirname
const ROOT = resolve(HERE, '../../../..')
const PACKAGE_NAME = 'knotport-server-linux-x64.tar.gz'
const BUILD_IMAGE = 'debian:bookworm'
const BUILD_VOLUME = 'knotport-cloud-gateway-build'
const GUARD_NAME = 'knotport-guard-linux-x64'
const REMOTE_DIR = '.cache/knotport-cloud-gateway'

const USAGE = `Usage: pnpm install:cloud-gateway -- <where> <address> [options]

Where to install (one of):
  --gcloud-instance <name>      A Google Compute Engine instance, reached with gcloud over IAP
      --gcloud-project <id>       defaults to the active gcloud project
      --gcloud-zone <zone>        defaults to the active gcloud zone
      --gcloud-configuration <n>  gcloud configuration to use
      --no-iap                    connect to the instance's own address instead of through IAP
  --ssh <user@host>             Any Linux x64 server reached with ssh
The server needs Linux on x86_64, systemd, and 2 GB of memory or more.

How phones and computers reach it (one of):
  --private-host <ip>           A Tailscale or private IPv4 address of the server to listen on;
                                phones reach it while they are on that network
  --https-host <name>           A host name that resolves to the server: installs Caddy, which
                                gets its certificate (ports 80 and 443 must be open)
  --tailscale-funnel <port>     Publish through Tailscale Funnel on 443, 8443 or 10000
  --address <wss://host[:port]> An address you already route to the gateway's local port

Options:
  --port <port>                 Local port on the server (default 8787)
  --package <file>              Install this ${PACKAGE_NAME} instead of building one
  --build-only                  Build the package and stop
  --force                       Install even when the server has too little free memory
  --public-relay                Also carry any computer whose owner enters this address for internet access (no code needed)
  --no-public-relay             Stop doing that
  --link                        Also link this computer to the gateway when the install finishes
  --grant-task-access           Skip the install: let every phone paired with the gateway that has
                                connected once see and act on its tasks
  --knotport <path>             The knotport command on this computer (default: knotport)
`

function fail(message) {
  console.error(`[cloud-gateway] ${message}`)
  process.exit(1)
}

function run(command, args, { capture = false, env, input } = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    env: env ? { ...process.env, ...env } : process.env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    input,
    stdio:
      input !== undefined
        ? ['pipe', 'inherit', 'inherit']
        : capture
          ? ['ignore', 'pipe', 'inherit']
          : 'inherit'
  })
  if (result.error) {
    fail(`${command} could not run: ${result.error.message}`)
  }
  if (result.status !== 0) {
    fail(`${command} ${args[0] ?? ''} exited with ${result.status ?? result.signal}.`)
  }
  return capture ? result.stdout : ''
}

const quote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`

function parse() {
  let parsed
  try {
    parsed = parseArgs({
      args: process.argv.slice(2).filter((arg) => arg !== '--'),
      options: {
        'gcloud-instance': { type: 'string' },
        'gcloud-project': { type: 'string' },
        'gcloud-zone': { type: 'string' },
        'gcloud-configuration': { type: 'string' },
        'no-iap': { type: 'boolean', default: false },
        ssh: { type: 'string' },
        'tailscale-funnel': { type: 'string' },
        address: { type: 'string' },
        'https-host': { type: 'string' },
        'private-host': { type: 'string' },
        port: { type: 'string', default: '8787' },
        package: { type: 'string' },
        'build-only': { type: 'boolean', default: false },
        'public-relay': { type: 'boolean', default: false },
        'no-public-relay': { type: 'boolean', default: false },
        link: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        'grant-task-access': { type: 'boolean', default: false },
        knotport: { type: 'string', default: 'knotport' },
        help: { type: 'boolean', default: false }
      }
    }).values
  } catch (error) {
    fail(`${error.message}\n\n${USAGE}`)
  }
  if (parsed.help) {
    console.log(USAGE)
    process.exit(0)
  }
  if (parsed['build-only']) {
    return parsed
  }
  if (!parsed['gcloud-instance'] === !parsed.ssh) {
    fail(`Pass exactly one of --gcloud-instance and --ssh.\n\n${USAGE}`)
  }
  if (parsed.ssh && !/^(?:[a-z0-9_][a-z0-9_.-]*@)?[a-z0-9][a-z0-9_.-]*$/i.test(parsed.ssh)) {
    fail('Use a plain SSH host or user@host.')
  }
  if (parsed['gcloud-instance'] && !/^[a-z][a-z0-9-]*$/.test(parsed['gcloud-instance'])) {
    fail('Use a Compute Engine instance name.')
  }
  if (parsed['private-host']) {
    const parts = parsed['private-host'].split('.')
    const [a, b] = parts.map(Number)
    if (
      parts.length !== 4 ||
      parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) ||
      !(
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      )
    ) {
      fail('Use a private or Tailscale IPv4 address.')
    }
  }
  if (parsed['grant-task-access']) {
    return parsed
  }
  const ways = [
    parsed['tailscale-funnel'],
    parsed.address,
    parsed['https-host'],
    parsed['private-host']
  ].filter(Boolean)
  if (ways.length !== 1) {
    fail(
      `Pass exactly one of --https-host, --private-host, --tailscale-funnel and --address.\n\n${USAGE}`
    )
  }
  if (parsed['https-host'] && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(parsed['https-host'])) {
    fail('--https-host must be a host name, like gateway.example.com.')
  }
  if (
    parsed['tailscale-funnel'] &&
    !['443', '8443', '10000'].includes(parsed['tailscale-funnel'])
  ) {
    fail('Tailscale Funnel only publishes ports 443, 8443 and 10000.')
  }
  if (
    parsed.address &&
    (!/^wss:\/\/[a-z0-9][a-z0-9.-]*(?::\d{1,5})?$/i.test(parsed.address) ||
      !URL.canParse(parsed.address))
  ) {
    fail('--address must look like wss://host or wss://host:port.')
  }
  const port = Number(parsed.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail('--port must be a port between 1024 and 65535.')
  }
  return parsed
}

function buildPackage() {
  const outDir = join(ROOT, 'out', 'cloud-gateway')
  mkdirSync(outDir, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const pnpmVersion = /^pnpm@([0-9.]+)/.exec(manifest.packageManager ?? '')?.[1]
  // The server package bundles a pinned Node; build with the same one.
  const nodeVersion = /version: '([0-9.]+)'/.exec(
    readFileSync(join(ROOT, 'src/shared/node-runtime/node-runtime-pin.ts'), 'utf8')
  )?.[1]
  const commit = run('git', ['rev-parse', 'HEAD'], { capture: true }).trim()
  if (!pnpmVersion || !nodeVersion) {
    fail('Could not read the pinned pnpm and Node versions from this checkout.')
  }
  console.error(
    `[cloud-gateway] Building ${PACKAGE_NAME} in a linux/amd64 container (slow the first time)`
  )
  run('docker', [
    'run',
    '--rm',
    '--platform',
    'linux/amd64',
    '-e',
    `KNOTPORT_CLOUD_GATEWAY_NODE_VERSION=${nodeVersion}`,
    '-e',
    `KNOTPORT_CLOUD_GATEWAY_PNPM_VERSION=${pnpmVersion}`,
    '-e',
    `KNOTPORT_CLOUD_GATEWAY_SOURCE_COMMIT=${commit}`,
    '-v',
    `${ROOT}:/src:ro`,
    '-v',
    `${BUILD_VOLUME}:/work`,
    '-v',
    `${outDir}:/out`,
    BUILD_IMAGE,
    'sh',
    '/src/config/scripts/knotportd-distribution/cloud-gateway/build-cloud-gateway-in-container.sh'
  ])
  const built = join(outDir, PACKAGE_NAME)
  if (!existsSync(built)) {
    fail(`The build finished without ${built}.`)
  }
  return built
}

/** Runs a shell command on the server and copies files to it, over gcloud or plain ssh. */
function remote(options) {
  if (options.ssh) {
    return {
      label: options.ssh,
      exec: (script, capture) => run('ssh', [options.ssh, script], { capture }),
      copy: (files, directory) => run('scp', ['-q', ...files, `${options.ssh}:${directory}/`])
    }
  }
  const instance = options['gcloud-instance']
  const scope = options['gcloud-configuration']
    ? [`--configuration=${options['gcloud-configuration']}`]
    : []
  const target = [
    ...(options['gcloud-project'] ? [`--project=${options['gcloud-project']}`] : []),
    ...(options['gcloud-zone'] ? [`--zone=${options['gcloud-zone']}`] : []),
    ...(options['no-iap'] ? [] : ['--tunnel-through-iap'])
  ]
  return {
    label: instance,
    exec: (script, capture) =>
      run('gcloud', [...scope, 'compute', 'ssh', instance, ...target, `--command=${script}`], {
        capture
      }),
    copy: (files, directory) =>
      run('gcloud', [...scope, 'compute', 'scp', ...target, ...files, `${instance}:${directory}/`])
  }
}

function install(options, packagePath) {
  const server = remote(options)
  const megabytes = (statSync(packagePath).size / 1024 / 1024).toFixed(0)
  console.error(`[cloud-gateway] Uploading ${megabytes} MB to ${server.label}`)
  server.exec(`mkdir -p ${REMOTE_DIR}`, false)
  // The sandbox helper agents need is built beside the package; older packages come without it.
  const guardPath = join(dirname(packagePath), GUARD_NAME)
  const guard = existsSync(guardPath)
  server.copy(
    [packagePath, ...(guard ? [guardPath] : []), join(HERE, 'cloud-gateway-remote-install.sh')],
    REMOTE_DIR
  )
  const env = [
    `KNOTPORT_CLOUD_GATEWAY_PACKAGE="$HOME/${REMOTE_DIR}/${PACKAGE_NAME}"`,
    `KNOTPORT_CLOUD_GATEWAY_GUARD=${guard ? `"$HOME/${REMOTE_DIR}/${GUARD_NAME}"` : "''"}`,
    `KNOTPORT_CLOUD_GATEWAY_PORT=${quote(options.port)}`,
    `KNOTPORT_CLOUD_GATEWAY_ADDRESS=${quote(options.address ?? '')}`,
    `KNOTPORT_CLOUD_GATEWAY_FUNNEL=${quote(options['tailscale-funnel'] ?? '')}`,
    `KNOTPORT_CLOUD_GATEWAY_PRIVATE_HOST=${quote(options['private-host'] ?? '')}`,
    `KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST=${quote(options['https-host'] ?? '')}`,
    `KNOTPORT_CLOUD_GATEWAY_FORCE=${options.force ? '1' : ''}`,
    `KNOTPORT_CLOUD_GATEWAY_PUBLIC=${options['no-public-relay'] ? '0' : options['public-relay'] ? '1' : ''}`
  ].join(' ')
  const output = server.exec(`${env} sh ${REMOTE_DIR}/cloud-gateway-remote-install.sh`, true)
  const line = (name) =>
    output
      .split('\n')
      .find((entry) => entry.startsWith(`${name}=`))
      ?.slice(name.length + 1)
  const address = line('address')
  const phone = JSON.parse(line('phone') ?? 'null')?.result
  const link = JSON.parse(line('link') ?? 'null')?.result
  if (!address || !link?.code) {
    fail('The gateway installed, but did not report its address and link code.')
  }
  return { address, phone, link }
}

/** Phones get no task access by pairing alone; the gateway's owner grants it, here over SSH. */
function grantTaskAccess(options) {
  const server = remote(options)
  const bin = '"$HOME/.local/share/knotport-cloud-gateway/current/bin/knotport-ide"'
  const listed = JSON.parse(server.exec(`${bin} pair devices --json`, true))
  const phones = (listed.result?.devices ?? []).filter(
    (device) => device.scope === 'mobile' && device.lastSeenAt
  )
  if (phones.length === 0) {
    fail(
      'No paired phone has connected to the gateway yet. Pair one and open Knotport Mobile once.'
    )
  }
  for (const phone of phones) {
    if (!/^[0-9a-f-]{36}$/.test(phone.deviceId)) {
      continue
    }
    server.exec(`${bin} pair tasks ${phone.deviceId}`, false)
  }
}

const options = parse()
if (options['grant-task-access']) {
  grantTaskAccess(options)
  process.exit(0)
}
const packagePath = options.package ? resolve(options.package) : buildPackage()
if (!existsSync(packagePath)) {
  fail(`No package at ${packagePath}.`)
}
if (options['build-only']) {
  console.log(packagePath)
  process.exit(0)
}
const { address, phone, link } = install(options, packagePath)

console.log(`\nThe Knotport cloud gateway is running at ${address}\n`)
if (phone?.available && phone.pairingUrl) {
  console.log('Pair your phone with it (open on the phone, or scan as a QR code):')
  console.log(`  ${phone.pairingUrl}\n`)
}
if (options.link) {
  run(options.knotport, ['pair', 'gateway', '--code', '-'], { input: link.code })
  console.log('\nThis computer is linked to the gateway.')
} else {
  console.log('Use this one-time code in Phone & Gateways to link this computer:')
  console.log(link.code)
  console.log(`The code works once and expires ${new Date(link.expiresAt).toLocaleString()}.`)
}
