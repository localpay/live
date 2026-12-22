$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (Test-Path '.env') { Write-Host '.env exists; not overwritten'; exit 0 }
function New-Secret {
  $bytes = New-Object byte[] 24
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}
$lines = @(
  "ADMIN_PASSWORD=$(New-Secret)",
  "VIEWER_PASSWORD=$(New-Secret)",
  "ENGINE_SECRET=$(New-Secret)",
  "ENABLE_TEST_PATTERN=true",
  "WEB_BIND=127.0.0.1",
  "WEB_PORT=8080",
  "RTMP_BIND=127.0.0.1",
  "RTMP_PORT=1935",
  "SECURE_COOKIE=false",
  "MIN_FREE_MB=256"
)
[System.IO.File]::WriteAllLines((Join-Path (Get-Location).Path '.env'),$lines,[System.Text.UTF8Encoding]::new($false))
Write-Host 'Created .env. Keep this file private; restrict NTFS permissions.'
