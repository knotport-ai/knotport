import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  isCloudGatewaySignInFailure,
  parseSshServer,
  type CloudGatewayInstallFailure,
  type CloudGatewayInstallStep
} from '../../../../shared/gateway/cloud-gateway-install'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'

const NEW_SERVER = 'new'
const field =
  'min-w-0 w-full rounded-md border border-border bg-transparent px-2 py-1 text-xs disabled:opacity-50'
const button =
  'shrink-0 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50'

type Mode = 'server' | 'code'
/** `auto`: no password, ssh-agent and the usual keys, then a question if the server wants one. */
type SignIn = 'auto' | 'password' | 'key'

/** The explanation says it all; the raw error would only add noise. */
const EXPLAINED = new Set<CloudGatewayInstallFailure>([
  'ssh-auth',
  'ssh-refused',
  'ssh-host-name',
  'ssh-unreachable',
  'ssh-cancelled'
])

const serverKey = (server: Pick<SshTarget, 'host' | 'port' | 'username'>): string =>
  `${server.username}@${server.host}:${server.port}`
/** The same server saved twice is offered once. */
const distinct = (servers: SshTarget[]): SshTarget[] =>
  [
    ...new Map([...servers].reverse().map((server) => [serverKey(server), server])).values()
  ].reverse()

/** Adds a cloud gateway: installed on a server over SSH in one step, or linked with its code. */
export function MobileCloudGatewaySetup({
  busy,
  onJoin,
  onInstalled
}: {
  busy: boolean
  onJoin: (code: string) => void
  onInstalled: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [mode, setMode] = useState<Mode | null>(null)
  const [servers, setServers] = useState<SshTarget[]>([])
  const [serverId, setServerId] = useState(NEW_SERVER)
  const [host, setHost] = useState('')
  const [username, setUsername] = useState('root')
  const [port, setPort] = useState('22')
  const [signIn, setSignIn] = useState<SignIn>('auto')
  const [password, setPassword] = useState('')
  const [sudoPassword, setSudoPassword] = useState('')
  const [identityFile, setIdentityFile] = useState('')
  const [publicHost, setPublicHost] = useState('')
  const [code, setCode] = useState('')
  const [installing, setInstalling] = useState(false)
  const [step, setStep] = useState<CloudGatewayInstallStep>('connecting')
  const [failure, setFailure] = useState<{
    reason: CloudGatewayInstallFailure
    detail?: string
  } | null>(null)

  useEffect(() => window.api.mobile.onCloudGatewayInstallStep(setStep), [])

  const openServers = (): void => {
    setMode('server')
    void window.api.ssh
      .listTargets()
      .then((all) => {
        const own = distinct(all.filter((target) => target.owner === undefined))
        setServers(own)
        setServerId(own[0]?.id ?? NEW_SERVER)
      })
      .catch(() => undefined)
  }

  const isNew = serverId === NEW_SERVER
  const portNumber = Number(port)
  const ready =
    !isNew ||
    (host.trim() !== '' &&
      username.trim() !== '' &&
      Number.isInteger(portNumber) &&
      portNumber > 0 &&
      portNumber < 65536 &&
      (signIn !== 'key' || identityFile.trim() !== ''))

  /** A pasted `user@host` or ssh command fills the other fields in. */
  const enterHost = (value: string): void => {
    const server = parseSshServer(value)
    setHost(/[\s@]|^ssh:|:\d+$/.test(value.trim()) ? server.host : value)
    if (server.username) {
      setUsername(server.username)
    }
    if (server.port) {
      setPort(String(server.port))
    }
  }

  const install = async (): Promise<void> => {
    setInstalling(true)
    setFailure(null)
    setStep('connecting')
    let added: SshTarget | null = null
    let signedIn = false
    try {
      let targetId = serverId
      const known = isNew
        ? servers.find(
            (server) =>
              signIn !== 'key' &&
              serverKey(server) ===
                serverKey({ host: host.trim(), port: portNumber, username: username.trim() })
          )
        : undefined
      if (known) {
        targetId = known.id
      } else if (isNew) {
        const { target } = await window.api.ssh.addTarget({
          target: {
            label: host.trim(),
            host: host.trim(),
            port: portNumber,
            username: username.trim(),
            ...(signIn === 'key' ? { identityFile: identityFile.trim() } : {}),
            source: 'manual',
            // Saved for the gateway; it opens as a workspace host only if the owner connects it.
            reconnectOnLaunch: false
          }
        })
        targetId = target.id
        added = target
      }
      const result = await window.api.mobile.installCloudGateway({
        targetId,
        ...(publicHost.trim() ? { publicHost: publicHost.trim() } : {}),
        ...(signIn === 'password' && password ? { password } : {}),
        ...(sudoPassword ? { sudoPassword } : {})
      })
      signedIn = result.ok || !isCloudGatewaySignInFailure(result.reason)
      if (result.ok) {
        onInstalled()
      } else {
        setFailure(result)
        if (result.reason === 'ssh-auth' && signIn === 'auto') {
          // The likeliest next step: type the password here.
          setSignIn('password')
        }
      }
    } catch (error) {
      setFailure({ reason: 'failed', detail: error instanceof Error ? error.message : undefined })
    } finally {
      if (added && signedIn) {
        // A retry uses the saved server instead of adding it again.
        const saved = added
        setServers((current) => [...current, saved])
        setServerId(saved.id)
        // A saved server keeps its own key file.
        setSignIn((current) => (current === 'key' ? 'auto' : current))
      } else if (added) {
        // Nothing to keep: the details stay in the form to be corrected.
        await window.api.ssh.removeTarget({ id: added.id }).catch(() => undefined)
      }
      setInstalling(false)
    }
  }

  const steps: Record<CloudGatewayInstallStep, string> = {
    connecting: t('components.mobile.gateways.setup.connecting', 'Connecting to the server…'),
    checking: t('components.mobile.gateways.setup.checking', 'Checking the server…'),
    uploading: t('components.mobile.gateways.setup.uploading', 'Uploading the gateway…'),
    installing: t(
      'components.mobile.gateways.setup.installing',
      'Installing and starting. This can take a few minutes…'
    ),
    linking: t('components.mobile.gateways.setup.linking', 'Linking this computer…')
  }
  const reasons: Record<CloudGatewayInstallFailure, string> = {
    ssh: t(
      'components.mobile.gateways.failure.ssh',
      'Could not sign in to the server. Check its address, user name and sign-in method, then try again.'
    ),
    'ssh-auth': t(
      'components.mobile.gateways.failure.sshAuth',
      'The server did not accept this sign-in. Enter the password, or choose a private key, then try again. Check the user name too.'
    ),
    'ssh-refused': t(
      'components.mobile.gateways.failure.sshRefused',
      'The server is reachable, but nothing answers on this SSH port. Check the port, and that SSH is running on the server.'
    ),
    'ssh-host-name': t(
      'components.mobile.gateways.failure.sshHostName',
      'This server name was not found. Check the spelling, or enter its IP address.'
    ),
    'ssh-unreachable': t(
      'components.mobile.gateways.failure.sshUnreachable',
      'The server did not answer. Check that it is on. For a Tailscale or private address, check that this computer is on that network.'
    ),
    'ssh-host-key': t(
      'components.mobile.gateways.failure.sshHostKey',
      'The server’s identity could not be confirmed. Connect to it once with ssh in a terminal, check its key, then try again.'
    ),
    'ssh-cancelled': t(
      'components.mobile.gateways.failure.sshCancelled',
      'Sign-in was cancelled. Try again when you are ready.'
    ),
    disk: t(
      'components.mobile.gateways.failure.disk',
      'The server’s disk is full or nearly full. Free at least 600 MB there, then try again. Nothing was installed.'
    ),
    platform: t(
      'components.mobile.gateways.failure.platform',
      'This server can’t run the gateway. Use one with 64-bit (x86) Linux and systemd, such as Ubuntu or Debian.'
    ),
    memory: t(
      'components.mobile.gateways.failure.memory',
      'This server has too little free memory. Stop something on it, or use one with 2 GB or more.'
    ),
    sudo: t(
      'components.mobile.gateways.failure.sudo',
      'This step needs administrator rights on the server. Enter the account’s sudo password below and try again, or sign in as root.'
    ),
    packages: t(
      'components.mobile.gateways.failure.packages',
      'A needed package could not be installed. Automatic setup needs Debian or Ubuntu with internet access; on other systems install it yourself, then try again.'
    ),
    'web-server': t(
      'components.mobile.gateways.failure.webServer',
      'Another website already uses this server’s ports 80 and 443. Enter the server’s Tailscale or private address as the gateway address below, which doesn’t need those ports, or use a different server.'
    ),
    address: t(
      'components.mobile.gateways.failure.address',
      'Phones can’t reach this address. Enter the server’s public IP, domain, or its Tailscale or private IP as the gateway address below.'
    ),
    'package-missing': t(
      'components.mobile.gateways.failure.packageMissing',
      'This copy of Knotport doesn’t include the server package. Reinstall or update Knotport, then try again.'
    ),
    start: t(
      'components.mobile.gateways.failure.start',
      'The gateway was installed but did not start, so it was turned off again. Try again; if it repeats, send us the details below.'
    ),
    unreachable: t(
      'components.mobile.gateways.failure.unreachable',
      'The gateway is running but can’t be reached. Open TCP ports 80 and 443 in the server’s firewall and in your cloud provider’s console, then try again.'
    ),
    'unreachable-private': t(
      'components.mobile.gateways.failure.unreachablePrivate',
      'The gateway is running, but this computer can’t reach the address below. Check that both are on the same Tailscale or private network and that the server’s firewall allows this port, then try again.'
    ),
    busy: t(
      'components.mobile.gateways.failure.busy',
      'Another installation is running, or the server already runs its own Knotport service. Wait a moment and try again, or use a different server or account.'
    ),
    failed: t(
      'components.mobile.gateways.failure.failed',
      'The installation did not finish. Try again; if it repeats, send us the details below.'
    )
  }

  if (mode === null) {
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={openServers}>
          {t('components.mobile.gateways.setup.server', 'Set up on my server')}
        </button>
        <button type="button" className={button} disabled={busy} onClick={() => setMode('code')}>
          {t('components.mobile.gateways.setup.existing', 'Use a link code')}
        </button>
      </div>
    )
  }

  const cancel = (
    <button
      type="button"
      className={button}
      disabled={busy || installing}
      onClick={() => {
        setMode(null)
        setFailure(null)
      }}
    >
      {t('components.mobile.gateways.setup.cancel', 'Cancel')}
    </button>
  )

  if (mode === 'code') {
    return (
      <form
        className="mt-2 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (code.trim()) {
            onJoin(code.trim())
          }
        }}
      >
        <input
          className={`${field} font-mono`}
          value={code}
          disabled={busy}
          spellCheck={false}
          autoFocus
          placeholder="knotport-gateway-link:…"
          aria-label={t('components.mobile.gateways.code', 'Link code')}
          onChange={(event) => setCode(event.target.value)}
        />
        <button type="submit" className={button} disabled={busy || code.trim() === ''}>
          {t('components.mobile.gateways.join', 'Link')}
        </button>
        {cancel}
      </form>
    )
  }

  const text = (
    label: string,
    value: string,
    set: (value: string) => void,
    placeholder?: string,
    type: 'text' | 'password' = 'text'
  ): React.JSX.Element => (
    <label className="block min-w-0 text-xs text-muted-foreground">
      {label}
      <input
        className={`${field} mt-0.5 text-foreground`}
        type={type}
        autoComplete="off"
        value={value}
        disabled={installing}
        spellCheck={false}
        autoCapitalize="off"
        placeholder={placeholder}
        onChange={(event) => set(event.target.value)}
      />
    </label>
  )

  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !installing) {
          void install()
        }
      }}
    >
      {servers.length > 0 ? (
        <label className="block text-xs text-muted-foreground">
          {t('components.mobile.gateways.setup.choose', 'Server')}
          <select
            className={`${field} mt-0.5 text-foreground`}
            value={serverId}
            disabled={installing}
            onChange={(event) => {
              setServerId(event.target.value)
              setSignIn('auto')
              setPassword('')
              setSudoPassword('')
              setFailure(null)
            }}
          >
            {servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.label === server.host
                  ? `${server.username}@${server.host}`
                  : `${server.label} (${server.username}@${server.host})`}
              </option>
            ))}
            <option value={NEW_SERVER}>
              {t('components.mobile.gateways.setup.newServer', 'Another server…')}
            </option>
          </select>
        </label>
      ) : null}
      {isNew ? (
        <>
          {text(
            t('components.mobile.gateways.setup.host', 'Server address'),
            host,
            enterHost,
            'user@203.0.113.7'
          )}
          <div className="grid grid-cols-2 gap-2">
            {text(
              t('components.mobile.gateways.setup.username', 'User name'),
              username,
              setUsername
            )}
            {text(t('components.mobile.gateways.setup.port', 'SSH port'), port, setPort)}
          </div>
        </>
      ) : null}
      <label className="block text-xs text-muted-foreground">
        {t('components.mobile.gateways.setup.signIn', 'Sign in with')}
        <select
          className={`${field} mt-0.5 text-foreground`}
          value={signIn}
          disabled={installing}
          onChange={(event) => setSignIn(event.target.value as SignIn)}
        >
          <option value="auto">
            {t('components.mobile.gateways.setup.signInAuto', 'Automatic (recommended)')}
          </option>
          <option value="password">
            {t('components.mobile.gateways.setup.signInPassword', 'Password')}
          </option>
          {isNew ? (
            <option value="key">
              {t('components.mobile.gateways.setup.signInKey', 'Private key file')}
            </option>
          ) : null}
        </select>
      </label>
      {signIn === 'auto' ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'components.mobile.gateways.setup.autoHint',
            'Works for servers that need no password, such as Tailscale SSH, and for keys already on this computer. If the server wants a password, you’ll be asked.'
          )}
        </p>
      ) : signIn === 'password' ? (
        <>
          {text(
            t('components.mobile.gateways.setup.password', 'Password'),
            password,
            setPassword,
            undefined,
            'password'
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              'components.mobile.gateways.setup.passwordHint',
              'Used for this setup only, not saved.'
            )}
          </p>
        </>
      ) : (
        text(
          t('components.mobile.gateways.setup.keyPath', 'Private key file'),
          identityFile,
          setIdentityFile,
          '~/.ssh/id_ed25519'
        )
      )}
      {failure?.reason === 'sudo' || sudoPassword
        ? text(
            t(
              'components.mobile.gateways.setup.sudoPassword',
              'Administrator (sudo) password, not saved'
            ),
            sudoPassword,
            setSudoPassword,
            undefined,
            'password'
          )
        : null}
      {text(
        t('components.mobile.gateways.setup.gatewayAddress', 'Gateway address (optional)'),
        publicHost,
        setPublicHost,
        t('components.mobile.gateways.setup.gatewayAddressAuto', 'Chosen automatically')
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'components.mobile.gateways.setup.addressNote',
          'A public server works from any network. A Tailscale or private server works while your phone is on that network. A gateway already running there is linked as it is.'
        )}
      </p>
      {failure ? (
        <div className="text-xs text-destructive" role="alert">
          {failure.reason === 'ssh-auth' && signIn === 'password' && password
            ? t(
                'components.mobile.gateways.failure.password',
                'The password or user name is not right. Check both, then try again. Some servers don’t allow passwords; use a private key there.'
              )
            : reasons[failure.reason]}
          {failure.detail && !EXPLAINED.has(failure.reason) ? (
            <p className="mt-1 break-words text-muted-foreground">
              {t('components.mobile.gateways.setup.details', 'Details: {{value0}}', {
                value0: failure.detail
              })}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={button} disabled={busy || installing || !ready}>
          {t('components.mobile.gateways.setup.install', 'Install and connect')}
        </button>
        {cancel}
        {installing ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {steps[step]}
          </span>
        ) : null}
      </div>
    </form>
  )
}
