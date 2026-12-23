$ErrorActionPreference = "Stop"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20 veya üzeri kurulu olmalı."
}
Write-Host "IBAN Manager güvenlik anahtarları" -ForegroundColor Cyan
$session = node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64'))"
$encryption = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"
$setup = node -e "process.stdout.write(require('crypto').randomBytes(36).toString('base64'))"
$password = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))"
Write-Host ""
Write-Host "SESSION_SECRET=$session"
Write-Host "IBAN_ENCRYPTION_KEY=$encryption"
Write-Host "INITIAL_SETUP_KEY=$setup"
Write-Host "POSTGRES_PASSWORD=$password"
Write-Host ""
Write-Warning "Bu değerleri yalnızca backend/.env dosyasında saklayın. GitHub'a, ekran görüntüsüne veya frontend'e koymayın."
