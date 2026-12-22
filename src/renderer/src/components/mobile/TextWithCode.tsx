/** A translated sentence with its literal parts, such as a setting's name, set as code. */
export function TextWithCode({
  text,
  codes
}: {
  text: string
  codes: string[]
}): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let rest = text
  for (const code of codes) {
    const at = rest.indexOf(code)
    if (at === -1) {
      continue
    }
    parts.push(rest.slice(0, at))
    parts.push(
      <code key={code} className="font-mono text-[0.92em] text-foreground [overflow-wrap:anywhere]">
        {code}
      </code>
    )
    rest = rest.slice(at + code.length)
  }
  return (
    <>
      {parts}
      {rest}
    </>
  )
}
