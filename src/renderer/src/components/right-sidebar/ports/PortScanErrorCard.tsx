import { DuotoneServer } from '@/components/icons/duotone-icons'
import { EmptyState } from '@/components/ui/EmptyState'
import * as i18nModule from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type { WorkspacePortScanUnsupportedCode } from '../../../../../shared/workspace/ports/workspace-ports'

const HOST_START_PROBE = '__KNOTPORT_HOST_START__'

function readActiveLocale(): string {
  try {
    const lang = i18nModule.i18n?.resolvedLanguage ?? i18nModule.i18n?.language
    if (typeof lang === 'string' && lang.trim().length > 0) {
      return lang
    }
  } catch {
    // Tests may partially mock `@/i18n/i18n`.
  }
  return 'en'
}

function formatPortHostTitle(
  key: string,
  fallback: string,
  hostLabel: string,
  hostLabelIsFallback: boolean,
  t: Translate
): string {
  if (!hostLabelIsFallback) {
    return t(key, fallback, { host: hostLabel })
  }
  const probed = t(key, fallback, { host: HOST_START_PROBE })
  if (!probed.trimStart().startsWith(HOST_START_PROBE)) {
    return t(key, fallback, { host: hostLabel })
  }
  const trimmed = hostLabel.trim()
  if (trimmed.length === 0) {
    return t(key, fallback, { host: hostLabel })
  }
  const [first, ...rest] = Array.from(trimmed)
  const capitalized = `${first.toLocaleUpperCase(readActiveLocale())}${rest.join('')}`
  return t(key, fallback, { host: capitalized })
}

function unsupportedGuidanceForCode(code: WorkspacePortScanUnsupportedCode, t: Translate): string {
  switch (code) {
    case 'ssh-direct-host':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedSsh',
        'Port detection isn’t available for direct SSH hosts yet. Move this project to a Knotport server on this host to see its ports.'
      )
    case 'server-update-required':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedServerUpdate',
        'Update Knotport on this server to check SSH host ports.'
      )
    case 'runtime-unsupported':
      return t(
        'emptyState.rightSidebar.portsScanUnsupportedRuntime',
        'This Knotport runtime doesn’t support port scanning yet.'
      )
  }
}

export function PortScanErrorCard({
  hostLabel,
  hostLabelIsFallback = false,
  reason,
  unsupportedCode,
  refreshing,
  onRetry
}: {
  hostLabel: string
  /** True when `hostLabel` is a translated generic fallback ("this host" / "this computer") rather than a host identifier. */
  hostLabelIsFallback?: boolean
  reason: string
  /** Structured unsupported code carried by the scan result; never inferred from host kind or message text. */
  unsupportedCode?: WorkspacePortScanUnsupportedCode
  refreshing: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (unsupportedCode) {
    return (
      <div className="px-3 py-2">
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneServer size={22} />}
          title={formatPortHostTitle(
            'emptyState.rightSidebar.portsScanUnavailable',
            'Port scanning isn’t available on {{host}}',
            hostLabel,
            hostLabelIsFallback,
            t
          )}
          description={unsupportedGuidanceForCode(unsupportedCode, t)}
        />
      </div>
    )
  }
  const failure = describeLoadFailure(reason, t('emptyState.rightSidebar.portsNoun', 'ports'), t, {
    title: formatPortHostTitle(
      'emptyState.rightSidebar.portsScanFailed',
      'Couldn’t scan ports on {{host}}',
      hostLabel,
      hostLabelIsFallback,
      t
    ),
    preserveTitle: true
  })
  return (
    <div className="px-3 py-2">
      <EmptyState
        size="card"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{ retry: true, busy: refreshing, onClick: onRetry }}
      />
    </div>
  )
}
