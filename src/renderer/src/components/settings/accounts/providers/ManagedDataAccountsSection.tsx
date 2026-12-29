import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  ManagedDataAccountProvider,
  ManagedDataAccountsState
} from '../../../../../../shared/agent-accounts/managed-account-types'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '../../../ui/dialog'
import { NoticeSlot } from '../../../ui/notice-slot'
import { SwapLabel } from '../../../ui/swap-label'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { AccountCard } from '../account-card'
import { AccountRowActionButton, SavedAccountList } from '../provider-account-list'

type Snapshot = { opencode?: ManagedDataAccountsState; devin?: ManagedDataAccountsState }

/** Null for a host that is too old to say. */
const managedAccounts = createAsyncCache<ManagedDataAccountsState | null>()

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function ManagedDataAccountsSection({
  provider,
  target
}: {
  provider: ManagedDataAccountProvider
  target: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removeId, setRemoveId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const accounts = useCachedAsync(
    managedAccounts,
    { host: environmentId ?? 'local', key: provider },
    async () => {
      const snapshot = await callRuntimeRpc<Snapshot>(target, 'accounts.listData')
      return snapshot[provider] ?? null
    }
  )
  const state = accounts.data ?? null
  const error = actionError ?? (accounts.error === null ? null : errorMessage(accounts.error))

  async function refresh(): Promise<void> {
    setBusy(true)
    setActionError(null)
    await accounts.refresh()
    setBusy(false)
  }

  async function mutate(action: 'select' | 'remove', accountId: string | null): Promise<void> {
    setBusy(true)
    setActionError(null)
    try {
      accounts.update(
        await callRuntimeRpc<ManagedDataAccountsState>(target, `accounts.${action}Data`, {
          provider,
          accountId
        })
      )
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const command = `knotport account add --agent ${provider}`
  return (
    <SettingsGroup
      title={
        provider === 'opencode'
          ? t('auto.lib.agent.catalog.e7a4ca5103', 'OpenCode')
          : t('auto.lib.agent.catalog.fc80296033', 'Devin')
      }
      description={t(
        'accounts.managedData.description',
        'Add accounts by running this command in a terminal on the Knotport host. Selection applies to new explicit agent launches on that host; direct SSH relay and Windows-hosted WSL launches use their own credentials.'
      )}
    >
      <div className="py-3">
        <code className="text-xs">{command}</code>
        <div className="flex gap-2 pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void window.api.ui
                .writeClipboardText(command)
                .then(() => setCopied(true))
                .catch((cause: unknown) => setActionError(String(cause)))
            }}
          >
            <SwapLabel
              active={copied ? 'copied' : 'copy'}
              align="center"
              options={{
                copied: t('accounts.managedData.copied', 'Copied'),
                copy: t('accounts.managedData.add', 'Copy setup command')
              }}
            />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              void refresh()
            }}
          >
            {t('accounts.managedData.refresh', 'Refresh accounts')}
          </Button>
        </div>
        <NoticeSlot open={Boolean(error) || (!state && !accounts.loading)}>
          {error ? (
            <p role="alert" className="pt-3 text-xs text-destructive">
              {error}
            </p>
          ) : (
            <p className="pt-3 text-xs text-muted-foreground">
              {t(
                'accounts.managedData.upgrade',
                'If accounts do not appear, update or restart the Knotport host.'
              )}
            </p>
          )}
        </NoticeSlot>
      </div>
      {(state || accounts.loading) && (
        <div data-settings-row="" className="space-y-2 py-3">
          <AccountCard
            title={t('accounts.managedData.system', 'System default')}
            active={state?.activeAccountId === null}
            onSelect={() => {
              void mutate('select', null)
            }}
            selectDisabled={busy || !state || state.activeAccountId === null}
          />
          <SavedAccountList
            list={`accounts:${provider}`}
            loaded={state !== null}
            accounts={state?.accounts ?? []}
            resetKey={`${provider}:${environmentId ?? 'local'}`}
            t={t}
            getSearchText={(account) =>
              [account.label, ...account.integrations].filter(Boolean).join(' ')
            }
            renderAccount={(account) => {
              const isActive = state?.activeAccountId === account.id
              const integrations = account.integrations.join(', ')
              return (
                <AccountCard
                  key={account.id}
                  title={account.label}
                  active={isActive}
                  detail={
                    integrations ? <span className="truncate">{integrations}</span> : undefined
                  }
                  onSelect={() => {
                    void mutate('select', account.id)
                  }}
                  selectDisabled={busy || isActive}
                  actions={
                    <AccountRowActionButton
                      icon={<Trash2 className="size-3.5" />}
                      label={t('accounts.managedData.remove', 'Remove')}
                      disabled={busy}
                      destructive
                      onClick={(event) => {
                        event.stopPropagation()
                        setRemoveId(account.id)
                      }}
                    />
                  }
                />
              )
            }}
          />
        </div>
      )}
      <Dialog
        open={removeId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRemoveId(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('accounts.managedData.removeTitle', 'Remove managed account?')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'accounts.managedData.removeDescription',
                'Stop agents using this profile first. Removal deletes its saved credentials and conversation data. Your system login stays unchanged.'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveId(null)}>
              {t('accounts.managedData.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const id = removeId
                setRemoveId(null)
                if (id) {
                  void mutate('remove', id)
                }
              }}
            >
              {t('accounts.managedData.remove', 'Remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  )
}
