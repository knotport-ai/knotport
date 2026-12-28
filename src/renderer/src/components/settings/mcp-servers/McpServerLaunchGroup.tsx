// A server page's own details: Launch (name, command, arguments and environment) for a command
// server, Connection (name, URL and headers) for an HTTP server. Edits stay unsaved until saved
// explicitly or submitted with Enter, and never get clobbered by background refreshes while dirty.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { BotToolSecretRows } from '@/components/bots/BotToolSecretRows'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { BOT_TOOL_NAME_PATTERN } from '../../../../../shared/bot-tools'
import {
  botToolDraftError,
  botToolDraftInput,
  draftFromServer,
  type BotToolDraft
} from '../../../../../shared/bots/bot-tool-draft'
import {
  readMcpServerDetails,
  updateMcpServer,
  type McpServerDetails,
  type McpServerView
} from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { formatMcpLaunchArgs, parseMcpLaunchArgs } from './mcp-server-launch-args'
import { mcpServerTitle } from './mcp-server-words'
import { showMcpServerChangeToast } from './mcp-server-change-toast'
import {
  McpLaunchField,
  McpLaunchFieldsPlaceholder,
  type McpSecretRowPlaces
} from './McpServerLaunchFields'
import { McpServerSharedProcessDisclosure } from './McpServerSharedProcessDisclosure'

const NO_SECRET_ROWS: McpSecretRowPlaces = { count: 0, saved: false }
// For the next visit's placeholders.
const secretRowPlaces = createAsyncCache<McpSecretRowPlaces>()

export function McpServerLaunchGroup({
  target,
  server,
  platform,
  readOnly,
  onSaved
}: {
  target: RuntimeClientTarget
  server: McpServerView
  platform: NodeJS.Platform
  /** A plugin's server: its details are the plugin's. */
  readOnly: boolean
  /** Called after a successful save (e.g. so the page can update its title after a rename). */
  onSaved?: (updated: McpServerView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [details, setDetails] = useState<McpServerDetails | null>(null)
  const [draft, setDraft] = useState<BotToolDraft | null>(null)
  const [argsLine, setArgsLine] = useState('')
  const [revision, setRevision] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [secretRows, setSecretRows] = useCachedState(
    secretRowPlaces,
    { host: getRuntimeTargetHostId(target), key: server.id },
    NO_SECRET_ROWS
  )
  const [saving, setSaving] = useState(false)
  const dirtyRef = useRef(false)
  const lastRevisionLoadedRef = useRef(-1)
  const { id } = server

  useEffect(() => {
    const explicitReload = revision !== lastRevisionLoadedRef.current
    if (!explicitReload && dirtyRef.current) {
      return
    }
    let live = true
    setLoadError(null)
    void readMcpServerDetails(target, id).then(
      (read) => {
        if (!live || (!explicitReload && dirtyRef.current)) {
          return
        }
        lastRevisionLoadedRef.current = revision
        setDetails(read)
        const next = draftFromServer(read.server)
        setDraft(next)
        setArgsLine(
          formatMcpLaunchArgs(
            next.args.map((arg) => arg.value),
            platform
          ) ?? ''
        )
        setLoadError(null)
        const secrets = next.mode === 'command' ? next.env : next.headers
        setSecretRows({ count: secrets.length, saved: secrets.some((row) => row.configured) })
      },
      (error: unknown) => {
        if (!live) {
          return
        }
        setLoadError(botToolErrorMessage(error))
      }
    )
    return () => {
      live = false
    }
  }, [target, id, platform, revision, server.detail, server.name, setSecretRows])

  const groupTitle =
    server.transport === 'command'
      ? t('settings.mcpServers.launch.title', 'Launch')
      : t('settings.mcpServers.connection.title', 'Connection')

  const savedSnapshot = useMemo(() => {
    if (!details) {
      return null
    }
    const savedDraft = draftFromServer(details.server)
    const savedArgs =
      savedDraft.mode === 'command'
        ? (formatMcpLaunchArgs(
            savedDraft.args.map((arg) => arg.value),
            platform
          ) ?? '')
        : ''
    return { inputJson: JSON.stringify(botToolDraftInput(savedDraft)), argsLine: savedArgs }
  }, [details, platform])

  const command = draft?.mode === 'command'
  const args = useMemo(
    () => (draft && command ? parseMcpLaunchArgs(argsLine, platform) : []),
    [argsLine, command, draft, platform]
  )
  const argsFixed = Boolean(
    draft &&
    command &&
    formatMcpLaunchArgs(
      draft.args.map((arg) => arg.value),
      platform
    ) === null
  )
  const argsInvalid = Boolean(draft && command && !argsFixed && args === null)
  const nextDraft = useMemo(() => {
    if (!draft) {
      return null
    }
    if (command && args && !argsFixed) {
      return { ...draft, args: args.map((value, index) => ({ id: String(index), value })) }
    }
    return draft
  }, [args, argsFixed, command, draft])

  const dirty = useMemo(() => {
    if (readOnly || !draft || !nextDraft || !savedSnapshot) {
      return false
    }
    if (command && !argsFixed && argsLine !== savedSnapshot.argsLine) {
      return true
    }
    return JSON.stringify(botToolDraftInput(nextDraft)) !== savedSnapshot.inputJson
  }, [argsFixed, argsLine, command, draft, nextDraft, readOnly, savedSnapshot])
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  if (!details || !draft || !nextDraft || !savedSnapshot) {
    return (
      <SettingsGroup title={groupTitle}>
        {loadError ? (
          <div
            data-settings-row=""
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <p className="min-w-0 flex-1 text-sm text-destructive" role="alert">
              {loadError}
            </p>
            <Button
              variant="secondary-pill"
              size="sm"
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw />
              {t('settings.mcpServers.retry', 'Retry')}
            </Button>
          </div>
        ) : (
          <McpLaunchFieldsPlaceholder
            command={server.transport === 'command'}
            secrets={secretRows}
          />
        )}
        {server.transport === 'command' && !loadError ? (
          <McpServerSharedProcessDisclosure target={target} server={server} readOnly={readOnly} />
        ) : null}
      </SettingsGroup>
    )
  }

  const validationError =
    dirty && !argsInvalid ? botToolDraftError(nextDraft, platform, t, details) : null
  const argsFixedHint = t(
    'settings.mcpServers.launch.argsFixedHint',
    'These arguments contain special characters or line breaks and can’t be edited inline.'
  )

  const discard = (): void => {
    const restored = draftFromServer(details.server)
    setDraft(restored)
    setArgsLine(
      formatMcpLaunchArgs(
        restored.args.map((arg) => arg.value),
        platform
      ) ?? ''
    )
  }

  const save = (): void => {
    if (readOnly || saving || !dirty || argsInvalid) {
      return
    }
    const invalid = botToolDraftError(nextDraft, platform, t, details)
    if (invalid) {
      toast.error(invalid)
      return
    }
    setSaving(true)
    void updateMcpServer(target, id, details.version, botToolDraftInput(nextDraft))
      .then((updated) => {
        onSaved?.(updated)
        // Read the saved details back: saved values come back masked.
        setRevision((value) => value + 1)
        return showMcpServerChangeToast(
          target,
          t('settings.mcpServers.toast.saved', '{{name}} saved', {
            name: mcpServerTitle(updated.name)
          })
        )
      })
      .catch((error: unknown) => {
        const stale = error instanceof RuntimeRpcCallError && error.code === 'mcp_server_stale'
        if (stale) {
          setRevision((value) => value + 1)
        }
        toast.error(
          stale
            ? t(
                'settings.mcpServers.stale',
                'This server changed elsewhere. Showing it as it is now.'
              )
            : botToolErrorMessage(error)
        )
      })
      .finally(() => setSaving(false))
  }

  return (
    <SettingsGroup title={groupTitle}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <fieldset disabled={readOnly || saving} className="space-y-3 py-4">
          <McpLaunchField label={t('settings.mcpServers.launch.name', 'Name')}>
            {(fieldId) => (
              <Input
                id={fieldId}
                className="h-7"
                maxLength={64}
                aria-invalid={draft.name !== '' && !BOT_TOOL_NAME_PATTERN.test(draft.name)}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            )}
          </McpLaunchField>
          {command ? (
            <>
              <McpLaunchField label={t('settings.mcpServers.launch.command', 'Command')}>
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    variant="code"
                    className="h-7"
                    title={draft.command}
                    value={draft.command}
                    onChange={(event) => setDraft({ ...draft, command: event.target.value })}
                  />
                )}
              </McpLaunchField>
              <McpLaunchField label={t('settings.mcpServers.launch.args', 'Arguments')}>
                {(fieldId) => (
                  <div className="space-y-1">
                    <Input
                      id={fieldId}
                      variant="code"
                      className="h-7"
                      readOnly={argsFixed}
                      aria-invalid={argsInvalid}
                      title={argsFixed ? argsFixedHint : argsLine}
                      value={argsFixed ? draft.args.map((arg) => arg.value).join(' ') : argsLine}
                      onChange={(event) => setArgsLine(event.target.value)}
                    />
                    {argsInvalid ? (
                      <p className="text-xs text-destructive" role="alert">
                        {t(
                          'settings.mcpServers.launch.argsInvalid',
                          'Check for unclosed quotes or unsupported shell operators.'
                        )}
                      </p>
                    ) : null}
                    {argsFixed ? (
                      <p className="text-xs text-muted-foreground">{argsFixedHint}</p>
                    ) : null}
                  </div>
                )}
              </McpLaunchField>
              <McpLaunchField label={t('settings.mcpServers.launch.env', 'Environment')}>
                {() => (
                  <BotToolSecretRows
                    kind="variable"
                    dense
                    locked
                    rows={draft.env}
                    onChange={(env) => setDraft({ ...draft, env })}
                  />
                )}
              </McpLaunchField>
            </>
          ) : (
            <>
              <McpLaunchField label={t('settings.mcpServers.connection.url', 'URL')}>
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    variant="code"
                    className="h-7"
                    title={draft.url}
                    value={draft.url}
                    onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                  />
                )}
              </McpLaunchField>
              <McpLaunchField label={t('settings.mcpServers.connection.headers', 'Headers')}>
                {() => (
                  <BotToolSecretRows
                    kind="header"
                    dense
                    locked
                    rows={draft.headers}
                    onChange={(headers) => setDraft({ ...draft, headers })}
                  />
                )}
              </McpLaunchField>
            </>
          )}
          {validationError ? (
            <p className="text-xs text-destructive" role="alert">
              {validationError}
            </p>
          ) : null}
          {dirty && !readOnly ? (
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={discard}>
                {t('settings.bots.tools.details.cancel', 'Cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saving || argsInvalid || Boolean(validationError)}
              >
                {saving
                  ? t('settings.bots.tools.details.saving', 'Saving…')
                  : t('settings.bots.tools.details.save', 'Save changes')}
              </Button>
            </div>
          ) : null}
        </fieldset>
      </form>
      {command ? (
        <McpServerSharedProcessDisclosure target={target} server={server} readOnly={readOnly} />
      ) : null}
    </SettingsGroup>
  )
}
