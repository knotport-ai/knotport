export function readLocalePatterns({ patterns, values }) {
  const expressions = patterns.map(({ source, flags }) => new RegExp(source, flags))
  function read(value) {
    if (Array.isArray(value)) {
      return value.map(read)
    }
    if (value === null || typeof value !== 'object') {
      return value
    }
    if (Object.hasOwn(value, 'expression')) {
      return expressions[value.expression]
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, read(item)]))
  }
  return read(values)
}
