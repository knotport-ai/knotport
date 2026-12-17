import { ChevronDown, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useCloudGatewaySetupCopy } from './cloud-gateway-setup-copy'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import {
  cloudGatewayDnsAlias,
  isCloudGatewaySignInFailure,
  parseSshServer,
  type CloudGatewayInstallFailure,
  type CloudGatewayInstallStep
} from '../../../../shared/gateway/cloud-gateway-install'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'

const NEW_SERVER = 'new'
const field =
  'mt-1.5 h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50'

/** `auto`: no password, ssh-agent and the usual keys, then a question if the server wants one. */
type SignIn = 'auto' | 'password' | 'key'

const serverKey = (server: Pick<SshTarget, 'host' | 'port' | 'username'>): string =>
  `${server.username}@${server.host}:${server.port}`
/** The same server saved twice is offered once. */
const distinct = (servers: SshTarget[]): SshTarget[] =>
  [
    ...new Map(servers.toReversed().map((server) => [serverKey(server), server])).values()
  ].toReversed()

/** Installs a cloud gateway using an existing SSH target or a server entered here. */
export function MobileCloudGatewaySetup({
  busy,
  activate,
  onBack,
  onInstallingChange,
  onInstalled
}: {
  busy: boolean
  activate: boolean
  onBack: () => void
  onInstallingChange: (installing: boolean) => void
  onInstalled: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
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
  const [advanced, setAdvanced] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [step, setStep] = useState<CloudGatewayInstallStep>('connecting')
  const [failure, setFailure] = useState<{
    reason: CloudGatewayInstallFailure
    detail?: string
    triedPassword?: boolean
  } | null>(null)

  useEffect(() => window.api.mobile.onCloudGatewayInstallStep(setStep), [])

  useEffect(() => {
    let live = true
    void window.api.ssh
      .listTargets()
      .then((all) => {
        if (live) {
          setServers(distinct(all.filter((target) => target.owner === undefined)))
        }
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const isNew = serverId === NEW_SERVER
  const alias = cloudGatewayDnsAlias(
    publicHost.trim() ||
      (isNew ? host : (servers.find((server) => server.id === serverId)?.host ?? ''))
  )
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
    if (server.port !== undefined) {
      setPort(String(server.port))
    }
  }

  const install = async (): Promise<void> => {
    setInstalling(true)
    onInstallingChange(true)
    setPassword('')
    setSudoPassword('')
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
        activate,
        ...(publicHost.trim() ? { publicHost: publicHost.trim() } : {}),
        ...(signIn === 'password' && password ? { password } : {}),
        ...(sudoPassword ? { sudoPassword } : {})
      })
      signedIn = result.ok || !isCloudGatewaySignInFailure(result.reason)
      if (result.ok) {
        await onInstalled()
      } else {
        setFailure({
          reason: result.reason,
          triedPassword: signIn === 'password' && !!password,
          detail:
            result.reason === 'memory' && /^\d{1,7} MB$/.test(result.detail ?? '')
              ? result.detail
              : undefined
        })
        if (result.reason === 'ssh-auth' && signIn === 'auto') {
          // The likeliest next step: type the password here.
          setSignIn('password')
        }
        if (
          result.reason === 'address' ||
          result.reason === 'web-server' ||
          result.reason === 'unreachable-private'
        ) {
          setAdvanced(true)
        }
      }
    } catch {
      setFailure({ reason: 'failed' })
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
      onInstallingChange(false)
    }
  }

  const { steps, reasons } = useCloudGatewaySetupCopy()

  const text = (
    label: string,
    value: string,
    set: (value: string) => void,
    placeholder?: string,
    type: 'text' | 'password' = 'text'
  ): React.JSX.Element => (
    <label className="block min-w-0">
      <span className="block text-sm font-medium">{label}</span>
      <Input
        className="mt-1.5"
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
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !busy && !installing) {
          void install()
        }
      }}
    >
      {servers.length > 0 ? (
        <label className="block text-sm font-medium">
          {t('components.mobile.gateways.setup.choose', 'Server')}
          <select
            className={field}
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
              {t('components.mobile.gateways.design.newServer', 'Enter a server address')}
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
          {text(t('components.mobile.gateways.setup.username', 'User name'), username, setUsername)}
        </>
      ) : null}
      <label className="block text-sm font-medium">
        {t('components.mobile.gateways.setup.signIn', 'Sign in with')}
        <select
          className={field}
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
      <details
        open={advanced}
        onToggle={(event) => setAdvanced(event.currentTarget.open)}
        className="group rounded-lg bg-settings-control px-3 py-2"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between rounded text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          {t('components.mobile.gateways.design.advanced', 'Advanced settings')}
          <ChevronDown
            className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="mt-3 space-y-3">
          {isNew
            ? text(t('components.mobile.gateways.setup.port', 'SSH port'), port, setPort)
            : null}
          {text(
            t('components.mobile.gateways.setup.gatewayAddress', 'Gateway address (optional)'),
            publicHost,
            setPublicHost,
            t('components.mobile.gateways.setup.gatewayAddressAuto', 'Chosen automatically')
          )}
          {alias ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy || installing}
              onClick={() => setPublicHost(alias)}
            >
              {t('components.mobile.gateways.setup.useDnsAlias', 'Use {{name}} for HTTPS', {
                name: alias
              })}
            </Button>
          ) : null}
        </div>
      </details>
      {failure ? (
        <div className="text-xs text-destructive" role="alert">
          {failure.reason === 'ssh-auth' && failure.triedPassword
            ? t(
                'components.mobile.gateways.failure.password',
                'The password or user name is not right. Check both, then try again. Some servers don’t allow passwords; use a private key there.'
              )
            : reasons[failure.reason]}
          {failure.detail ? (
            <p className="mt-1 break-words text-muted-foreground">
              {t('components.mobile.gateways.setup.details', 'Details: {{value0}}', {
                value0: failure.detail
              })}
            </p>
          ) : null}
        </div>
      ) : null}
      {installing ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {steps[step]}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy || installing} onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
        <Button type="submit" disabled={busy || installing || !ready}>
          {activate
            ? t('components.mobile.gateways.setup.install', 'Install and connect')
            : t('components.mobile.gateways.management.installAndSave', 'Install and save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
