const DEFAULT_DYNAMIC_IMPORT_RETRIES = 2
const DEFAULT_DYNAMIC_IMPORT_BASE_DELAY_MS = 200

export type DynamicImportRetryOptions = {
  retries?: number
  baseDelayMs?: number
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function isKnownDynamicImportFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  if (error.name === 'ChunkLoadError') {
    return true
  }

  // Contain import-time SyntaxError from corrupt chunks; top-level evaluation errors such as JSON.parse are indistinguishable. Stack-frame heuristics vary by V8 and could silently restore crashes.
  if (error.name === 'SyntaxError') {
    return true
  }

  return [
    /failed to fetch dynamically imported module/i,
    /error loading dynamically imported module/i,
    /importing a module script failed/i,
    /failed to load module script/i,
    /loading chunk .+ failed/i,
    /unexpected token/i,
    /unexpected end of (input|script|json)/i
  ].some((pattern) => pattern.test(error.message))
}

/** Retries transient dynamic module fetch failures with short exponential backoff. */
export async function importModuleWithRetry<T>(
  loader: () => Promise<T>,
  options: DynamicImportRetryOptions = {}
): Promise<T> {
  const retries = options.retries ?? DEFAULT_DYNAMIC_IMPORT_RETRIES
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_DYNAMIC_IMPORT_BASE_DELAY_MS

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader()
    } catch (error) {
      lastError = error
      if (attempt < retries && isKnownDynamicImportFailure(error)) {
        await wait(baseDelayMs * 2 ** attempt)
        continue
      }
      throw error
    }
  }
  throw lastError
}

/** Loads a module with transient retry and contains persistent failures so callers never emit unhandled rejections. */
export async function importModuleSafely<T>(
  loader: () => Promise<T>,
  label: string,
  options?: DynamicImportRetryOptions
): Promise<T | null> {
  try {
    return await importModuleWithRetry(loader, options)
  } catch (error) {
    console.warn(`[dynamic-import] failed to load ${label}:`, error)
    return null
  }
}
