import React, { useEffect, useState } from 'react'
import { ExternalLink, Eye, EyeOff, KeyRound, Plug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { useTranslate } from '@/i18n/use-translate'
import type { ContextConnectorId } from '../../../../../shared/context-adapters/types'

export type ConnectConnectorDialogSubmission = {
  connectorId: ContextConnectorId
  accessToken?: string
  refreshToken?: string
  accountLabel?: string
  nodePath?: string
}

export type ConnectContextAdapterDialogProps = {
  open: boolean
  connectorId: ContextConnectorId | null
  displayName: string
  oauthAvailable?: boolean
  hint?: string | null
  submitting?: boolean
  startingOAuth?: boolean
  oauthNotice?: string | null
  error?: string | null
  onOpenChange: (open: boolean) => void
  onSubmit: (submission: ConnectConnectorDialogSubmission) => void
  onStartOAuth?: (connectorId: ContextConnectorId) => void
  onRetryAutoConnect?: (connectorId: ContextConnectorId) => void
}

function connectorDialogCopy(
  connectorId: ContextConnectorId,
  t: ReturnType<typeof useTranslate>
): {
  description: string
  secretLabel: string
  secretPlaceholder: string
  accountLabelPlaceholder: string
  isNodePath: boolean
  supportsRefreshToken: boolean
} {
  switch (connectorId) {
    case 'github':
      return {
        description: t(
          'settings.contextConnectors.dialog.githubDescription',
          'Paste a GitHub personal access token. It is encrypted locally in your profile vault and never shared.'
        ),
        secretLabel: t(
          'settings.contextConnectors.dialog.githubTokenLabel',
          'Personal access token'
        ),
        secretPlaceholder: 'ghp_... or github_pat_...',
        accountLabelPlaceholder: t(
          'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
          'Optional display label'
        ),
        isNodePath: false,
        supportsRefreshToken: false
      }
    case 'linear':
      return {
        description: t(
          'settings.contextConnectors.dialog.linearDescription',
          'Paste a Linear personal API key from Linear Settings -> Security & access. Stored encrypted on this host.'
        ),
        secretLabel: t('settings.contextConnectors.dialog.linearTokenLabel', 'API key'),
        secretPlaceholder: 'lin_api_...',
        accountLabelPlaceholder: t(
          'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
          'Optional display label'
        ),
        isNodePath: false,
        supportsRefreshToken: false
      }
    case 'gmail':
      return {
        description: t(
          'settings.contextConnectors.dialog.gmailDescription',
          'Sign in with Google or paste a Gmail OAuth access token. Tokens stay encrypted on this host.'
        ),
        secretLabel: t('settings.contextConnectors.dialog.gmailTokenLabel', 'OAuth access token'),
        secretPlaceholder: 'ya29....',
        accountLabelPlaceholder: t(
          'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
          'Optional display label'
        ),
        isNodePath: false,
        supportsRefreshToken: true
      }
    case 'slack':
      return {
        description: t(
          'settings.contextConnectors.dialog.slackDescription',
          'Paste a Slack user or bot OAuth token with channel read permissions. Stored encrypted on this host.'
        ),
        secretLabel: t('settings.contextConnectors.dialog.slackTokenLabel', 'OAuth token'),
        secretPlaceholder: 'xoxp-... or xoxb-...',
        accountLabelPlaceholder: t(
          'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
          'Optional display label'
        ),
        isNodePath: false,
        supportsRefreshToken: false
      }
    case 'timneh':
      return {
        description: t(
          'settings.contextConnectors.dialog.timnehDescription',
          'Enter your local Timneh node directory path or HTTP endpoint URL to link memory storage.'
        ),
        secretLabel: t(
          'settings.contextConnectors.dialog.timnehPathLabel',
          'Node path or endpoint'
        ),
        secretPlaceholder: '~/.timneh or http://127.0.0.1:4190',
        accountLabelPlaceholder: t(
          'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
          'Optional display label'
        ),
        isNodePath: true,
        supportsRefreshToken: false
      }
    // These sources have no provider-specific fields in the manual form.
    case 'google_calendar':
    case 'google_drive':
      break
  }
  return {
    description: t(
      'settings.contextConnectors.dialog.defaultDescription',
      'Enter credentials to connect this context source. Secrets stay encrypted on this host.'
    ),
    secretLabel: t('settings.contextConnectors.dialog.defaultTokenLabel', 'Access token'),
    secretPlaceholder: '...',
    accountLabelPlaceholder: t(
      'settings.contextConnectors.dialog.optionalAccountLabelPlaceholder',
      'Optional display label'
    ),
    isNodePath: false,
    supportsRefreshToken: false
  }
}

export function ConnectContextAdapterDialog({
  open,
  connectorId,
  displayName,
  oauthAvailable = false,
  hint = null,
  submitting = false,
  startingOAuth = false,
  oauthNotice = null,
  error = null,
  onOpenChange,
  onSubmit,
  onStartOAuth,
  onRetryAutoConnect
}: ConnectContextAdapterDialogProps): React.JSX.Element | null {
  const t = useTranslate()
  const [secretValue, setSecretValue] = useState('')
  const [refreshToken, setRefreshToken] = useState('')
  const [accountLabel, setAccountLabel] = useState('')
  const [showSecret, setShowSecret] = useState(false)

  useEffect(() => {
    if (open) {
      setSecretValue('')
      setRefreshToken('')
      setAccountLabel('')
      setShowSecret(false)
    }
  }, [open, connectorId])

  if (!connectorId) {
    return null
  }

  const copy = connectorDialogCopy(connectorId, t)
  const isBusy = submitting || startingOAuth
  const canSubmit = secretValue.trim().length > 0 && !isBusy

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const trimmed = secretValue.trim()
    if (!trimmed || isBusy) {
      return
    }
    const label = accountLabel.trim() || undefined
    if (copy.isNodePath) {
      onSubmit({
        connectorId,
        nodePath: trimmed,
        ...(label ? { accountLabel: label } : {})
      })
      return
    }
    const trimmedRefresh = refreshToken.trim() || undefined
    onSubmit({
      connectorId,
      accessToken: trimmed,
      ...(trimmedRefresh ? { refreshToken: trimmedRefresh } : {}),
      ...(label ? { accountLabel: label } : {})
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent steadyTop density="compact" busy={isBusy}>
        <DialogHeader>
          <DialogTitle>
            {t('settings.contextConnectors.dialog.title', 'Connect {{name}}', {
              name: displayName
            })}
          </DialogTitle>
          <DialogDescription>{hint ?? copy.description}</DialogDescription>
        </DialogHeader>

        {oauthAvailable && onStartOAuth ? (
          <div className="rounded-md bg-surface-inner p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">
                  {t('settings.contextConnectors.dialog.oauthHeading', 'Browser sign-in')}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t(
                    'settings.contextConnectors.dialog.oauthSubtext',
                    'Recommended when Google OAuth is configured on this host.'
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="default"
                size="xs"
                busy={startingOAuth}
                disabled={isBusy}
                onClick={() => onStartOAuth(connectorId)}
              >
                <ExternalLink className="size-3" />
                {t('settings.contextConnectors.dialog.signInWithGoogle', 'Sign in with Google')}
              </Button>
            </div>
            <NoticeSlot open={Boolean(oauthNotice)}>
              {oauthNotice ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <p className="text-xs text-muted-foreground">{oauthNotice}</p>
                  {onRetryAutoConnect ? (
                    <Button
                      type="button"
                      variant="secondary-pill"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => onRetryAutoConnect(connectorId)}
                    >
                      {t('settings.contextConnectors.dialog.finishSignIn', 'Complete connection')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </NoticeSlot>
          </div>
        ) : null}

        <form onSubmit={handleFormSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="context-connector-secret" variant="dialog-field">
              <KeyRound className="size-3.5 text-muted-foreground" />
              {copy.secretLabel}
            </Label>
            <div className="relative">
              <Input
                id="context-connector-secret"
                type={copy.isNodePath || showSecret ? 'text' : 'password'}
                variant="code"
                adornment={copy.isNodePath ? 'none' : 'trailing'}
                autoComplete="off"
                spellCheck={false}
                placeholder={copy.secretPlaceholder}
                value={secretValue}
                disabled={isBusy}
                onChange={(event) => setSecretValue(event.target.value)}
              />
              {!copy.isNodePath ? (
                <button
                  type="button"
                  aria-label={
                    showSecret
                      ? t('settings.contextConnectors.dialog.hideToken', 'Hide token')
                      : t('settings.contextConnectors.dialog.showToken', 'Show token')
                  }
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setShowSecret((prev) => !prev)}
                >
                  {showSecret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              ) : null}
            </div>
          </div>

          {copy.supportsRefreshToken ? (
            <div className="space-y-1.5">
              <Label htmlFor="context-connector-refresh-token" variant="dialog-field">
                {t(
                  'settings.contextConnectors.dialog.refreshTokenLabel',
                  'Refresh token (optional)'
                )}
              </Label>
              <Input
                id="context-connector-refresh-token"
                type="password"
                variant="code"
                autoComplete="off"
                spellCheck={false}
                placeholder="1//..."
                value={refreshToken}
                disabled={isBusy}
                onChange={(event) => setRefreshToken(event.target.value)}
              />
            </div>
          ) : null}

          <div>
            <div className="space-y-1.5">
              <Label htmlFor="context-connector-account-label" variant="dialog-field">
                {t('settings.contextConnectors.dialog.accountLabel', 'Account label (optional)')}
              </Label>
              <Input
                id="context-connector-account-label"
                type="text"
                autoComplete="off"
                placeholder={copy.accountLabelPlaceholder}
                value={accountLabel}
                disabled={isBusy}
                onChange={(event) => setAccountLabel(event.target.value)}
              />
            </div>

            <NoticeSlot open={Boolean(error)}>
              {error ? (
                <div className="pt-3">
                  <DialogError>{error}</DialogError>
                </div>
              ) : null}
            </NoticeSlot>
          </div>

          <DialogFooter>
            <DialogCancel />
            <Button
              type="submit"
              size="sm"
              busy={submitting}
              busyLabel={t('settings.contextConnectors.connecting', 'Connecting…')}
              disabled={!canSubmit}
            >
              <Plug className="size-3.5" />
              {t('settings.contextConnectors.connect', 'Connect')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
