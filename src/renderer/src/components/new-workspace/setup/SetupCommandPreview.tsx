export function SetupCommandPreview({
  setupConfig
}: {
  setupConfig: { command: string }
}): React.JSX.Element {
  return (
    <div className="rounded-md bg-surface-inner shadow-inner">
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] px-4 py-3 font-mono text-[12px] leading-5 text-foreground/90 scrollbar-sleek">
        {setupConfig.command}
      </pre>
    </div>
  )
}
