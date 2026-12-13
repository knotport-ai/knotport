import { gzipSync } from 'node:zlib'

/** Prefix bootstrap variables so payload scripts cannot shadow them. */
export function selfExtractingPowerShellScript(script: string): string {
  const payload = gzipSync(Buffer.from(script, 'utf-8'), { level: 9 }).toString('base64')
  return [
    `$KnotportScriptBytes = [Convert]::FromBase64String('${payload}')`,
    '$KnotportScriptMemory = New-Object System.IO.MemoryStream -ArgumentList (,$KnotportScriptBytes)',
    '$KnotportScriptGzip = New-Object System.IO.Compression.GZipStream -ArgumentList $KnotportScriptMemory, ([System.IO.Compression.CompressionMode]::Decompress)',
    '$KnotportScriptReader = New-Object System.IO.StreamReader -ArgumentList $KnotportScriptGzip, ([System.Text.Encoding]::UTF8)',
    '$KnotportScriptText = $KnotportScriptReader.ReadToEnd()',
    '$KnotportScriptReader.Dispose()',
    'Invoke-Expression $KnotportScriptText'
  ].join('\n')
}
