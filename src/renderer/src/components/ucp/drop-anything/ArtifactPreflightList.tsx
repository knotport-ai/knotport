// What the local preflight found, file and line only; the matched text is never shown.
import { CircleAlert, ShieldCheck } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ArtifactPreviewView } from '../../../../../shared/network/artifact-preview-view'
import { SmartTruncate } from '@/components/ui/smart-truncate'

export function ArtifactPreflightList({
  preflight,
  omitted
}: {
  preflight: ArtifactPreviewView['preflight']
  omitted: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const blocked = preflight.findings.filter((finding) => finding.severity === 'block')
  return (
    <div
      data-artifact-preflight={preflight.ok ? 'passed' : 'blocked'}
      className="flex flex-col gap-1.5 rounded-lg bg-surface-inner px-3 py-2.5"
    >
      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        {preflight.ok ? (
          <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden />
        ) : (
          <CircleAlert className="size-3.5 text-destructive" aria-hidden />
        )}
        <span>
          {preflight.ok
            ? t('ucp.artifact.preflightPassed', 'Preflight passed')
            : t('ucp.artifact.preflightBlocked', 'Preflight stopped this: {{count}} to fix', {
                count: blocked.length
              })}
        </span>
        <span className="ml-auto text-2xs font-normal text-muted-foreground tabular-nums">
          {t('ucp.artifact.preflightScanned', '{{count}} text files read', {
            count: preflight.scannedFiles,
            defaultValue_one: '{{count}} text file read'
          })}
        </span>
      </div>
      {preflight.findings.length > 0 || omitted.length > 0 ? (
        <ul className="flex flex-col gap-1 text-2xs">
          {preflight.findings.slice(0, 12).map((finding) => (
            <li
              key={`${finding.file}:${finding.line ?? 0}:${finding.rule}`}
              data-preflight-rule={finding.rule}
              className="flex min-w-0 items-baseline gap-2"
            >
              <span
                className={cn(
                  'shrink-0 font-medium',
                  finding.severity === 'block' ? 'text-destructive' : 'text-muted-foreground'
                )}
              >
                {finding.severity === 'block'
                  ? t('ucp.artifact.findingBlocked', 'Blocked')
                  : t('ucp.artifact.findingWarning', 'Note')}
              </span>
              <SmartTruncate
                mode="path"
                text={finding.line ? `${finding.file}:${finding.line}` : finding.file}
                className="font-mono text-muted-foreground"
              />
              <span className="min-w-0 truncate text-foreground">{finding.message}</span>
            </li>
          ))}
          {omitted.slice(0, 6).map((file) => (
            <li key={`omitted:${file}`} className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 font-medium text-muted-foreground">
                {t('ucp.artifact.leftOut', 'Left out')}
              </span>
              <SmartTruncate mode="path" text={file} className="font-mono text-muted-foreground" />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
