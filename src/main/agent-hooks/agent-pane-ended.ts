// Tells other parts of the host that a pane's agent is gone, without the hook layer importing them.
type AgentPaneEndedListener = (paneKey: string) => void

let onAgentPaneEnded: AgentPaneEndedListener | null = null

export function setAgentPaneEndedListener(listener: AgentPaneEndedListener | null): void {
  onAgentPaneEnded = listener
}

export function notifyAgentPaneEnded(paneKey: string): void {
  onAgentPaneEnded?.(paneKey)
}
