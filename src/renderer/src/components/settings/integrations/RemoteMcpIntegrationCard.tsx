import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Globe, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useClipboardTextCopyFeedback } from '@/hooks/clipboard/use-clipboard-text-copy-feedback'
import { useTranslate } from '@/i18n/use-translate'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { resolveRemoteMcpEndpoint } from './remote-mcp-endpoint'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'
import { SmartTruncate } from '@/components/ui/smart-truncate'

type ConnectionProbeState = 'idle' | 'checking' | 'ready' | 'unreachable'

type ExposedMcpTool = {
  name: string
  description: string
}

export const KNOTPORT_NETWORK_MCP_TOOL_NAMES = [
  'knotport_whoami',
  'knotport_search_network',
  'knotport_inspect_resource',
  'knotport_publish_resource',
  'knotport_list_my_resources'
] as const

function getExposedMcpTools(t: ReturnType<typeof useTranslate>): ExposedMcpTool[] {
  return [
    {
      name: 'knotport_whoami',
      description: t(
        'settings.remoteMcp.tools.whoami',
        'Return the signed-in Knotport account and active profile.'
      )
    },
    {
      name: 'knotport_search_network',
      description: t(
        'settings.remoteMcp.tools.searchNetwork',
        'Search shared resources published on the Knotport Network.'
      )
    },
    {
      name: 'knotport_inspect_resource',
      description: t(
        'settings.remoteMcp.tools.inspectResource',
        'Read metadata and content for a specific network resource.'
      )
    },
    {
      name: 'knotport_publish_resource',
      description: t(
        'settings.remoteMcp.tools.publishResource',
        'Publish a new resource to the Knotport Network.'
      )
    },
    {
      name: 'knotport_list_my_resources',
      description: t(
        'settings.remoteMcp.tools.listMyResources',
        'List resources published by your account.'
      )
    }
  ]
}

const CONNECTION_TEST_TIMEOUT_MS = 5000

export type RemoteMcpIntegrationCardProps = {
  /** Optional explicit Cloud API base URL override; defaults to active profile config. */
  cloudApiBaseUrl?: string | null
  /** Optional fetch implementation override for testing. */
  fetchImpl?: typeof fetch
  /** When true, renders flat inside Advanced bridges instead of wrapping in its own SettingsGroup. */
  embedded?: boolean
}

function ConnectionStatusPill({ state }: { state: ConnectionProbeState }): React.JSX.Element {
  const t = useTranslate()
  const pill = (of: ConnectionProbeState, tone: StatusBadgeTone, label: string) => (
    <StatusBadge
      tone={tone}
      busy={of === 'checking' && state === of}
      data-testid={state === of ? 'remote-mcp-status-pill' : undefined}
    >
      {label}
    </StatusBadge>
  )
  return (
    <SwapLabel
      active={state}
      align="end"
      options={{
        idle: pill('idle', 'neutral', t('settings.remoteMcp.status.oauth', 'OAuth 2.1')),
        checking: pill('checking', 'neutral', t('settings.remoteMcp.status.checking', 'Checking…')),
        ready: pill('ready', 'success', t('settings.remoteMcp.status.ready', 'Ready')),
        unreachable: pill(
          'unreachable',
          'error',
          t('settings.remoteMcp.status.unreachable', 'Unreachable')
        )
      }}
    />
  )
}

export function RemoteMcpIntegrationCard({
  cloudApiBaseUrl,
  fetchImpl,
  embedded = false
}: RemoteMcpIntegrationCardProps = {}): React.JSX.Element {
  const t = useTranslate()
  const [detectedBaseUrl, setDetectedBaseUrl] = useState<string | null>(null)
  const [probeState, setProbeState] = useState<ConnectionProbeState>('idle')
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (cloudApiBaseUrl !== undefined) {
      return
    }
    const authStatus = window.api?.knotportProfiles?.authStatus
    if (typeof authStatus !== 'function') {
      return
    }
    let cancelled = false
    void authStatus()
      .then((status) => {
        if (!cancelled && status?.cloudApiBaseUrl) {
          setDetectedBaseUrl(status.cloudApiBaseUrl)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [cloudApiBaseUrl])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const effectiveBaseUrl = cloudApiBaseUrl !== undefined ? cloudApiBaseUrl : detectedBaseUrl
  const endpoint = resolveRemoteMcpEndpoint(effectiveBaseUrl)
  const exposedTools = getExposedMcpTools(t)
  const { copyText, status: copyStatus } = useClipboardTextCopyFeedback(endpoint.mcpUrl)

  const handleTestConnection = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const timeoutId = window.setTimeout(() => controller.abort(), CONNECTION_TEST_TIMEOUT_MS)
    setProbeState('checking')
    try {
      const request = fetchImpl ?? globalThis.fetch
      const response = await request(endpoint.wellKnownUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      })
      if (abortRef.current !== controller) {
        return
      }
      setProbeState(response.ok ? 'ready' : 'unreachable')
    } catch {
      if (abortRef.current !== controller) {
        return
      }
      setProbeState('unreachable')
    } finally {
      window.clearTimeout(timeoutId)
    }
  }, [endpoint.wellKnownUrl, fetchImpl])

  const titleText = t('settings.remoteMcp.title', 'Remote MCP Server (ChatGPT / Claude)')
  const descriptionText = t(
    'settings.remoteMcp.description',
    'Expose Knotport Network tools to external AI clients (ChatGPT, Claude) over remote MCP with OAuth 2.1.'
  )
  const headerControls = (
    <div className="flex shrink-0 items-center gap-2">
      <ConnectionStatusPill state={probeState} />
      <Button
        type="button"
        variant="ghost"
        size="xs"
        busy={probeState === 'checking'}
        onClick={() => void handleTestConnection()}
      >
        <RefreshCw className="size-3" />
        {t('settings.remoteMcp.testConnection', 'Test connection')}
      </Button>
    </div>
  )

  const bodyRows = (
    <>
      <div data-settings-row="" className="space-y-2 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-[13px] font-medium text-foreground">
              {t('settings.remoteMcp.endpointLabel', 'Remote MCP URL')}
            </span>
            {endpoint.isLocalDev ? (
              <StatusBadge variant="tag">
                {t('settings.remoteMcp.localDevBadge', 'Local dev')}
              </StatusBadge>
            ) : null}
          </div>
          <Button type="button" variant="ghost" size="xs" onClick={() => void copyText()}>
            {copyStatus === 'copied' ? <Check className="size-3" /> : <Copy className="size-3" />}
            <SwapLabel
              active={copyStatus === 'copied' ? 'copied' : 'copy'}
              options={{
                copied: t('settings.remoteMcp.copied', 'Copied'),
                copy: t('settings.remoteMcp.copyUrl', 'Copy URL')
              }}
            />
          </Button>
        </div>
        <div>
          <div className="flex items-center py-1">
            <code
              data-testid="remote-mcp-url"
              className="min-w-0 flex-1 font-mono text-xs text-foreground select-all"
            >
              <SmartTruncate mode="url" text={endpoint.mcpUrl} />
            </code>
          </div>
          <NoticeSlot open={copyStatus === 'failed'}>
            {copyStatus === 'failed' ? (
              <p role="alert" className="pt-2 text-xs text-destructive">
                {t('settings.remoteMcp.copyFailed', 'Could not copy the Remote MCP URL.')}
              </p>
            ) : null}
          </NoticeSlot>
        </div>
      </div>

      <div data-settings-row="" className="space-y-2.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-foreground">
            {t('settings.remoteMcp.setupGuideTitle', 'Quick setup')}
          </span>
        </div>
        <Tabs defaultValue="openai-dots">
          <TabsList size="segmented">
            <TabsTrigger value="openai-dots">
              {t('settings.remoteMcp.tabs.openaiDots', 'OpenAI Dots / ChatGPT')}
            </TabsTrigger>
            <TabsTrigger value="claude">
              {t('settings.remoteMcp.tabs.claude', 'Claude Web / Desktop')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="openai-dots">
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
              <li>
                {t(
                  'settings.remoteMcp.openai.step1',
                  'Open ChatGPT Settings → Connectors and choose Custom MCP Connector (or OpenAI Dots).'
                )}
              </li>
              <li>
                {t(
                  'settings.remoteMcp.openai.step2',
                  'Paste the Remote MCP URL above as the server endpoint.'
                )}
              </li>
              <li>
                {t(
                  'settings.remoteMcp.openai.step3',
                  'Complete OAuth 2.1 sign-in with your Knotport account to authorize access.'
                )}
              </li>
            </ol>
          </TabsContent>

          <TabsContent value="claude">
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
              <li>
                {t(
                  'settings.remoteMcp.claude.step1',
                  'Open Claude Settings → Connectors and select Add custom connector.'
                )}
              </li>
              <li>
                {t(
                  'settings.remoteMcp.claude.step2',
                  'Paste the Remote MCP URL above as the remote MCP server URL.'
                )}
              </li>
              <li>
                {t(
                  'settings.remoteMcp.claude.step3',
                  'Complete OAuth 2.1 sign-in with your Knotport account to finish connecting.'
                )}
              </li>
            </ol>
          </TabsContent>
        </Tabs>
      </div>

      <div data-settings-row="" className="space-y-2 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-foreground">
            {t('settings.remoteMcp.toolsTitle', 'Exposed Knotport Network tools')}
          </span>
          <StatusBadge variant="tag">
            {t('settings.remoteMcp.toolsCount', '{{count}} tools', {
              count: exposedTools.length
            })}
          </StatusBadge>
        </div>
        <ul className="space-y-1.5">
          {exposedTools.map((tool) => (
            <li key={tool.name} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
              <code className="min-w-0 wrap-anywhere font-mono text-2xs text-foreground">
                {tool.name}
              </code>
              <span className="text-muted-foreground">{tool.description}</span>
            </li>
          ))}
        </ul>
      </div>

      <div data-settings-row="" className="py-2.5">
        <p
          className="text-xs leading-5 text-muted-foreground"
          data-testid="remote-mcp-native-bot-note"
        >
          {t(
            'settings.remoteMcp.nativeBotNote',
            'Want to chat with an OpenAI Dot directly in Knotport or invite it to groups? Add one from Bots → + → Connect OpenAI Dot.'
          )}
        </p>
      </div>
    </>
  )

  if (embedded) {
    return (
      <div
        id={INTEGRATION_SETTING_TARGET_IDS.remoteMcp}
        data-settings-row=""
        className="scroll-mt-6 py-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <IntegrationIconBadge bare id="remote-mcp" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-medium text-foreground">{titleText}</p>
              <p className="text-xs text-muted-foreground">{descriptionText}</p>
            </div>
          </div>
          {headerControls}
        </div>
        <div className="mt-2 ml-8 divide-y divide-settings-divider">{bodyRows}</div>
      </div>
    )
  }

  return (
    <SettingsGroup
      openList
      id={INTEGRATION_SETTING_TARGET_IDS.remoteMcp}
      title={
        <span className="inline-flex items-center gap-2.5">
          <IntegrationIconBadge bare id="remote-mcp" />
          <span>{titleText}</span>
        </span>
      }
      description={descriptionText}
      action={headerControls}
    >
      {bodyRows}
    </SettingsGroup>
  )
}
