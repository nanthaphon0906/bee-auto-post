# Asks for the three secrets and stores them in Cloudflare. Values are typed here only, never shown or saved on this PC.
$env:Path += ";C:\Program Files\nodejs"
$env:WRANGLER_HIDE_BANNER = "true"
Set-Location $PSScriptRoot

function Send-Secret($name, $prompt, [switch]$Visible) {
  while ($true) {
    if ($Visible) { $plain = (Read-Host $prompt).Trim() }
    else {
      $sec = Read-Host -AsSecureString $prompt
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)).Trim()
    }
    if ($plain) { break }
    Write-Host "   Nothing was pasted. Copy it again and paste (right-click), then Enter." -ForegroundColor Yellow
  }
  if (-not $Visible) { Write-Host "   Got $($plain.Length) characters." }
  $plain | npx wrangler secret put $name | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host "   Saved $name" -ForegroundColor Green } else { Write-Host "   Failed to save $name" -ForegroundColor Red }
  $plain = $null
}

Write-Host ""
Write-Host "Client Key will show as you paste. Client Secret and password stay hidden - that's normal." -ForegroundColor Cyan
Send-Secret "TIKTOK_CLIENT_KEY"    "1/3 TikTok Client Key (Sandbox)" -Visible
Send-Secret "TIKTOK_CLIENT_SECRET" "2/3 TikTok Client Secret (Sandbox)"
Send-Secret "APP_PASSWORD"         "3/3 Make up an app password (NOT the client secret)"
Write-Host ""
Write-Host "Done. Tell Claude it's finished." -ForegroundColor Cyan
