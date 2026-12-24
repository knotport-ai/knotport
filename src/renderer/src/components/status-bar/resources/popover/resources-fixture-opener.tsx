import { useRef } from 'react'
import { StatusBarResources } from '../../composition/StatusBarResources'

/** A plain button that opens the Resource Manager, standing in for the control center. */
export function ResourcesOpener(): React.JSX.Element {
  const anchorRef = useRef<HTMLButtonElement>(null)
  return (
    <div className="relative">
      <StatusBarResources showResourceUsage showPorts={false} showSsh={false} anchorRef={anchorRef}>
        {({ open }) => (
          <button
            ref={anchorRef}
            type="button"
            data-resources-opener=""
            disabled={!open}
            onClick={() => open?.()}
          >
            Resources
          </button>
        )}
      </StatusBarResources>
    </div>
  )
}
