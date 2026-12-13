const command = process.argv[2]
console.error(
  command +
    ' is unavailable in the contributor source. See docs/development.md for the unsigned macOS recipe.'
)
process.exitCode = 1
