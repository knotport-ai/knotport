// Any "@" a coding agent could read as a file: a path, a quoted one, or one from the home folder.
const FILE_MENTION = /@(?=["'~./\\]|[A-Za-z]:|[^\s@]*[/\\])/g

/** Coding agents may read an `@path` in a prompt from disk by themselves, before the model decides
 *  anything. The prompt quotes another person's words, so none may look like one; the wide sign reads the
 *  same to the model, which keeps its own file tools. */
export function withoutFileMentions(prompt: string): string {
  return prompt.replace(FILE_MENTION, '\uff20')
}
