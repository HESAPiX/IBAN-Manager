$ErrorActionPreference = "Stop"
Write-Host "IBAN Manager güvenlik anahtarları" -ForegroundColor Cyan
$session = [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Minimum 0 -Maximum 256 }))
$encryption = [Convert]::ToBase64String([byte[]](1..32 | ForEach-Object { Get-Random -Minimum 0 -Maximum 256 }))
$setup = [Convert]::ToBase64String((1..36 | ForEach-Object { Get-Random -Minimum 0 -Maximum 256 }))
Write-Host ""
Write-Host "SESSION_SECRET=$session"
Write-Host "IBAN_ENCRYPTION_KEY=$encryption"
Write-Host "INITIAL_SETUP_KEY=$setup"
Write-Host ""
Write-Warning "Bu değerleri yalnızca backend/.env dosyasında saklayın. GitHub'a, ekran görüntüsüne veya frontend'e koymayın."
