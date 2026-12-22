import { useTranslate } from '@/i18n/use-translate'

/** Agents' files are edited only by the Knotport on their own computer. */
export function ConnectionsUnavailable({ remote }: { remote: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p data-settings-row="" className="py-3.5 text-sm text-badge-neutral">
      {remote
        ? t(
            'settings.connections.unavailable.remote',
            'Open the latest Knotport on that computer to manage these.'
          )
        : t(
            'settings.connections.unavailable.local',
            'Knotport couldn’t read this. Reopen Settings to try again.'
          )}
    </p>
  )
}
