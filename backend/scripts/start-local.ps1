$ErrorActionPreference = "Stop"
$Backend = Split-Path -Parent $PSScriptRoot
Set-Location $Backend

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20 veya üzeri kurulu olmalı."
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw "Docker Desktop kurulu ve çalışır durumda olmalı."
}

if (-not (Test-Path ".env")) {
  $session = node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64'))"
  $encryption = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"
  $setup = node -e "process.stdout.write(require('crypto').randomBytes(36).toString('base64url'))"
  $password = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))"
  $content = Get-Content ".env.example" -Raw
  $content = $content.Replace("POSTGRES_PASSWORD=CHANGE_THIS_TO_A_LONG_RANDOM_PASSWORD", "POSTGRES_PASSWORD=$password")
  $content = $content.Replace("CHANGE_THIS_PASSWORD", $password)
  $content = $content.Replace("SESSION_SECRET=GENERATE_A_RANDOM_SECRET_AT_LEAST_32_BYTES", "SESSION_SECRET=$session")
  $content = $content.Replace("IBAN_ENCRYPTION_KEY=GENERATE_A_SEPARATE_32_BYTE_BASE64_KEY", "IBAN_ENCRYPTION_KEY=$encryption")
  $content = $content.Replace("INITIAL_SETUP_KEY=GENERATE_A_ONE_TIME_SETUP_SECRET", "INITIAL_SETUP_KEY=$setup")
  [System.IO.File]::WriteAllText(".env", $content, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ""
  Write-Host "İlk yönetici hesabını oluştururken kullanacağınız kurulum anahtarı:" -ForegroundColor Yellow
  Write-Host $setup -ForegroundColor Cyan
  Write-Warning "Bu anahtarı güvenli yerde saklayın. .env dosyası dışında paylaşmayın."
}

docker compose up -d postgres
if (-not (Test-Path "node_modules")) { npm install }
npm run migrate
Write-Host ""
Write-Host "IBAN Manager başlatılıyor: http://localhost:3001" -ForegroundColor Green
Write-Host "Aynı ağdaki cihazlar için bu bilgisayarın yerel IP adresini kullanın."
npm start
