// Puts a Knotport cloud gateway on a server over the app's own SSH connection, then links this
// computer to it. A server that already runs one is linked as it is, without being changed.
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  CLOUD_GATEWAY_INSTALL_FAILURES,
  cloudGatewayHttpsHost,
  cloudGatewayPrivateHost,
  gatewayReach,
  type CloudGatewayInstallFailure,
  type CloudGatewayInstallResult,
  type CloudGatewayInstallStep
} from '../../shared/gateway/cloud-gateway-install'
import { quotePosixShell } from '../../shared/shell/launch/shell-argument-quoting'
import { execCommand, isSshCommandExitError } from '../ssh/remote-exec/remote-exec-command'
import type { SshConnection } from '../ssh/connection/ssh-connection'

const PACKAGE_NAME = 'knotport-server-linux-x64.tar.gz'
const GUARD_NAME = 'knotport-guard-linux-x64'
const SCRIPT_NAME = 'cloud-gateway-remote-install.sh'
const REMOTE_DIR = '.cache/knotport-cloud-gateway'
const PORT = 8787
/** The package, its unpacked files, and room for the gateway's own data. */
const NEEDED_DISK_MB = 600
const INSTALL_TIMEOUT_MS = 12 * 60_000
// A new certificate takes a moment to be issued after the server first answers.
const LINK_TRIES = 12
const LINK_RETRY_MS = 5_000

export class CloudGatewayInstallError extends Error {
  constructor(
    readonly reason: CloudGatewayInstallFailure,
    detail = ''
  ) {
    super(detail)
    this.name = 'CloudGatewayInstallError'
  }
}

export type CloudGatewayInstallConnection = Pick<
  SshConnection,
  'exec' | 'execWithClosedStdin' | 'usesSystemSshTransport' | 'openFileUploadSession'
>

type Options = {
  connection: CloudGatewayInstallConnection
  /** What the SSH server is addressed by, used when the owner names no public host. */
  sshHost: string
  publicHost?: string
  /** Answers sudo on the server; sent over SSH on standard input, never in a command. */
  sudoPassword?: string
  /** Folder holding the server package, the sandbox helper and the install script. */
  scriptPath?: string
  resources: string
  progress: (step: CloudGatewayInstallStep) => void
  /** Redeems a link code on this computer. */
  link: (code: string) => Promise<{ ok: boolean; message?: string }>
  retryMs?: number
}

const PROBE = [
  'printf "home=%s\\n" "$HOME"',
  'printf "platform=%s-%s\\n" "$(uname -s)" "$(uname -m)"',
  'printf "disk=%s\\n" "$(df -Pk "$HOME" | awk \'NR == 2 { print int($4 / 1024) }\')"',
  // The address of this server that the owner's computer actually reached, and its Tailscale one.
  'set -- ${SSH_CONNECTION:-}',
  'printf "reached=%s\\n" "${3:-}"',
  'printf "tailscale=%s\\n" "$(tailscale ip -4 2>/dev/null | head -n 1)"',
  'export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"',
  'bin="$HOME/.local/share/knotport-cloud-gateway/current/bin/knotport-ide"',
  'if [ -x "$bin" ] && systemctl --user is-active --quiet knotport-serve.service; then ' +
    'addr="$(systemctl --user cat knotport-serve.service 2>/dev/null | grep -oE "wss?://[A-Za-z0-9.:-]+" | head -n 1)"; ' +
    'if [ -n "$addr" ]; then printf "address=%s\\n" "$addr"; ' +
    'printf "link=%s\\n" "$(timeout 20 "$bin" pair gateway --offer --address "$addr" --json 2>/dev/null | tr -d "\\n")"; fi; fi'
].join('; ')

function field(output: string, name: string): string | undefined {
  return output
    .split('\n')
    .find((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1)
    .trim()
}

function linkCode(output: string): string | undefined {
  const raw = field(output, 'link')
  if (!raw) {
    return undefined
  }
  try {
    const parsed = JSON.parse(raw) as { code?: unknown; result?: { code?: unknown } }
    const code = parsed.result?.code ?? parsed.code
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

function remoteFailure(error: unknown, notes: string): CloudGatewayInstallError {
  if (error instanceof CloudGatewayInstallError) {
    return error
  }
  // The script names what stopped it; its last note says it in words.
  const named = isSshCommandExitError(error) ? field(error.stdout, 'failure') : undefined
  const reason = CLOUD_GATEWAY_INSTALL_FAILURES.find((candidate) => candidate === named)
  // Never send remote command output, link material or SSH errors to the renderer.
  const memory = reason === 'memory' && /\b(\d{1,7}) MB of memory to spare/.exec(notes)
  return new CloudGatewayInstallError(reason ?? 'failed', memory ? `${memory[1]} MB` : '')
}

/** Public servers get their own certificate; a Tailscale or private one is listened on directly. */
function gatewayPlace(options: Options, probe: string): { host: string; private: boolean } {
  const wanted = options.publicHost?.trim() || options.sshHost
  const requested = cloudGatewayPrivateHost(wanted)
  if (requested?.endsWith('.ts.net')) {
    const tail = cloudGatewayPrivateHost(field(probe, 'tailscale') ?? '')
    if (!tail?.startsWith('100.') || tail.endsWith('.ts.net')) {
      throw new CloudGatewayInstallError('address')
    }
    return { host: tail, private: true }
  }
  const candidates = options.publicHost ? [wanted] : [wanted, field(probe, 'reached')]
  for (const candidate of candidates) {
    const https = candidate && cloudGatewayHttpsHost(candidate)
    const own = candidate && cloudGatewayPrivateHost(candidate)
    if (https || own) {
      return https ? { host: https, private: false } : { host: own as string, private: true }
    }
  }
  throw new CloudGatewayInstallError('address')
}

export async function installCloudGateway(options: Options): Promise<{
  address: string
  reused: boolean
}> {
  const { connection, progress } = options
  progress('checking')
  const probe = await execCommand(connection, PROBE, { timeoutMs: 60_000 }).catch((error) => {
    throw remoteFailure(error, '')
  })
  const runningAddress = field(probe, 'address')
  const runningCode = linkCode(probe)
  if (runningAddress && runningCode) {
    progress('linking')
    await linkWithRetry(options, runningCode, runningAddress)
    return { address: runningAddress, reused: true }
  }

  const home = field(probe, 'home')
  if (field(probe, 'platform') !== 'Linux-x86_64' || !home?.startsWith('/')) {
    throw new CloudGatewayInstallError('platform')
  }
  const place = gatewayPlace(options, probe)
  const disk = Number(field(probe, 'disk') || Number.NaN)
  if (!Number.isSafeInteger(disk) || disk < 0) {
    throw new CloudGatewayInstallError('disk')
  }
  if (disk < NEEDED_DISK_MB) {
    throw new CloudGatewayInstallError('disk', `${disk} MB / ${NEEDED_DISK_MB} MB`)
  }
  const localFile = (file: string): string =>
    file === SCRIPT_NAME && options.scriptPath ? options.scriptPath : join(options.resources, file)
  const files = [PACKAGE_NAME, GUARD_NAME, SCRIPT_NAME]
  for (const file of files) {
    await access(localFile(file)).catch(() => {
      throw new CloudGatewayInstallError('package-missing')
    })
  }

  progress('uploading')
  const remote = `${home}/${REMOTE_DIR}`
  let notes = ''
  try {
    await execCommand(connection, `mkdir -p -m 700 -- ${quotePosixShell(remote)}`, {
      timeoutMs: 30_000
    })
    const upload = await connection.openFileUploadSession()
    try {
      for (const file of files) {
        await upload.uploadFile(localFile(file), `${remote}/${file}`)
      }
    } finally {
      upload.close()
    }

    progress('installing')
    const environment = [
      `KNOTPORT_CLOUD_GATEWAY_PACKAGE=${quotePosixShell(`${remote}/${PACKAGE_NAME}`)}`,
      `KNOTPORT_CLOUD_GATEWAY_GUARD=${quotePosixShell(`${remote}/${GUARD_NAME}`)}`,
      `KNOTPORT_CLOUD_GATEWAY_PORT=${PORT}`,
      place.private
        ? `KNOTPORT_CLOUD_GATEWAY_PRIVATE_HOST=${quotePosixShell(place.host)}`
        : `KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST=${quotePosixShell(place.host)}`,
      ...(options.sudoPassword ? ['KNOTPORT_CLOUD_GATEWAY_SUDO_STDIN=1'] : [])
    ].join(' ')
    const output = await execCommand(
      connection,
      `${environment} sh ${quotePosixShell(`${remote}/${SCRIPT_NAME}`)}`,
      {
        timeoutMs: INSTALL_TIMEOUT_MS,
        ...(options.sudoPassword ? { stdin: Readable.from([`${options.sudoPassword}\n`]) } : {}),
        onStderr: (text) => {
          notes = `${notes}${text}`.slice(-16_384)
        }
      }
    )
    const code = linkCode(output)
    if (!code) {
      throw new CloudGatewayInstallError('start')
    }
    progress('linking')
    const address = field(output, 'address') ?? `wss://${place.host}`
    await linkWithRetry(options, code, address)
    return { address, reused: false }
  } catch (error) {
    throw remoteFailure(error, notes)
  }
}

async function linkWithRetry(options: Options, code: string, address: string): Promise<void> {
  for (let attempt = 0; attempt < LINK_TRIES; attempt++) {
    const linked = await options.link(code)
    if (linked.ok) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, options.retryMs ?? LINK_RETRY_MS))
  }
  throw gatewayReach(address) === 'internet'
    ? new CloudGatewayInstallError('unreachable')
    : new CloudGatewayInstallError('unreachable-private')
}

export function cloudGatewayInstallFailure(error: unknown): CloudGatewayInstallResult {
  return error instanceof CloudGatewayInstallError
    ? { ok: false, reason: error.reason, ...(error.message ? { detail: error.message } : {}) }
    : { ok: false, reason: 'failed' }
}
