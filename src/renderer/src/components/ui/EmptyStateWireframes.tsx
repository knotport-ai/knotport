import type React from 'react'

const shadowStyle: React.CSSProperties = {
  filter: 'var(--empty-state-wire-shadow)'
}

/** Tasks -> GitHub list first use: filter bar, two issue rows, one accent Create issue pill. */
export function TasksGitHubWireframe({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 216 118"
      width={216}
      height={118}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g style={shadowStyle}>
        <rect x="12" y="10" width="192" height="24" rx="7" fill="var(--surface-raised)" />
      </g>
      <rect x="20" y="18" width="44" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="70" y="18" width="28" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="104" y="18" width="24" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="158" y="16" width="38" height="12" rx="6" fill="var(--empty-state-mark)" />

      <g style={shadowStyle}>
        <rect x="12" y="42" width="192" height="30" rx="8" fill="var(--surface-raised)" />
      </g>
      <circle cx="26" cy="57" r="4.5" fill="var(--empty-state-wire-bar)" />
      <rect x="38" y="51" width="92" height="5.5" rx="2.75" fill="var(--empty-state-wire-title)" />
      <rect x="38" y="61" width="54" height="4.5" rx="2.25" fill="var(--empty-state-wire-slot)" />
      <rect x="164" y="53" width="30" height="8" rx="4" fill="var(--empty-state-wire-slot)" />

      <g style={shadowStyle}>
        <rect x="12" y="80" width="192" height="30" rx="8" fill="var(--surface-raised)" />
      </g>
      <circle cx="26" cy="95" r="4.5" fill="var(--empty-state-wire-bar)" />
      <rect x="38" y="89" width="76" height="5.5" rx="2.75" fill="var(--empty-state-wire-title)" />
      <rect x="38" y="99" width="42" height="4.5" rx="2.25" fill="var(--empty-state-wire-slot)" />
      <rect x="170" y="91" width="24" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
    </svg>
  )
}

/** Start page first use: recipient chip, composer surface, one accent New bot button. */
export function StartPageWireframe({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 216 112"
      width={216}
      height={112}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g style={shadowStyle}>
        <rect x="20" y="16" width="78" height="22" rx="11" fill="var(--surface-raised)" />
      </g>
      <circle cx="32" cy="27" r="5" fill="var(--empty-state-wire-bar)" />
      <rect x="42" y="24.5" width="44" height="5" rx="2.5" fill="var(--empty-state-wire-title)" />

      <g style={shadowStyle}>
        <rect x="12" y="46" width="192" height="54" rx="12" fill="var(--surface-raised)" />
      </g>
      <rect x="24" y="58" width="108" height="5.5" rx="2.75" fill="var(--empty-state-wire-bar)" />
      <rect x="24" y="69" width="68" height="4.5" rx="2.25" fill="var(--empty-state-wire-slot)" />
      <rect x="24" y="82" width="20" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="49" y="82" width="20" height="8" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="156" y="79" width="36" height="14" rx="7" fill="var(--empty-state-mark)" />
    </svg>
  )
}

/** Network -> My published first use: published rows with type pills and one accent Publish pill. */
export function NetworkPublishedWireframe({
  className
}: {
  className?: string
}): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 216 118"
      width={216}
      height={118}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g style={shadowStyle}>
        <rect x="12" y="10" width="192" height="24" rx="7" fill="var(--surface-raised)" />
      </g>
      <rect x="22" y="19" width="54" height="6" rx="3" fill="var(--empty-state-wire-title)" />
      <rect x="156" y="16" width="40" height="12" rx="6" fill="var(--empty-state-mark)" />

      <g style={shadowStyle}>
        <rect x="12" y="42" width="192" height="30" rx="8" fill="var(--surface-raised)" />
      </g>
      <rect x="22" y="51" width="14" height="12" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="44" y="51" width="70" height="5.5" rx="2.75" fill="var(--empty-state-wire-title)" />
      <rect x="44" y="61" width="44" height="4.5" rx="2.25" fill="var(--empty-state-wire-slot)" />
      <rect x="148" y="53" width="46" height="8" rx="4" fill="var(--empty-state-wire-bar)" />

      <g style={shadowStyle}>
        <rect x="12" y="80" width="192" height="30" rx="8" fill="var(--surface-raised)" />
      </g>
      <rect x="22" y="89" width="14" height="12" rx="4" fill="var(--empty-state-wire-slot)" />
      <rect x="44" y="89" width="82" height="5.5" rx="2.75" fill="var(--empty-state-wire-title)" />
      <rect x="44" y="99" width="38" height="4.5" rx="2.25" fill="var(--empty-state-wire-slot)" />
      <rect x="156" y="91" width="38" height="8" rx="4" fill="var(--empty-state-wire-bar)" />
    </svg>
  )
}
