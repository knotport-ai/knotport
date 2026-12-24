/** Two switches, one on and one off: the sidebar's control center. */
export function ControlCenterIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2.8" y="4.2" width="18.4" height="6.8" rx="3.4" />
      <circle cx="17.7" cy="7.6" r="1.85" fill="currentColor" stroke="none" />
      <rect x="2.8" y="13" width="18.4" height="6.8" rx="3.4" />
      <circle cx="6.4" cy="16.4" r="1.55" />
    </svg>
  )
}
