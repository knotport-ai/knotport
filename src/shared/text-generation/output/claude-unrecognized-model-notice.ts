// Claude Code prints this on stderr for a model released after it, then runs the model as asked:
// [claude-code:unrecognized_model] {"model":"claude-opus-5-6","query_source":"sdk"}
const NOTICE = '[claude-code:unrecognized_model]'

export function isClaudeUnrecognizedModelNotice(line: string): boolean {
  return line.trimStart().startsWith(NOTICE)
}

/** CLI output without the notice, which would otherwise be shown as the reason for an unrelated failure. */
export function withoutClaudeUnrecognizedModelNotice(output: string): string {
  return output.includes(NOTICE)
    ? output
        .split('\n')
        .filter((line) => !isClaudeUnrecognizedModelNotice(line))
        .join('\n')
    : output
}
