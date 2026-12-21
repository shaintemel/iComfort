# =====================================================================
# İETT toplayıcısını sürekli çalıştırır.
#   - collector.js çökerse 30 sn bekleyip yeniden başlatır
#   - tüm çıktıyı hem ekrana hem logs\collector-YYYY-MM-DD.log dosyasına
#     yazar (gün değişince yeni dosyaya geçer)
#   - bağlantı bilgileri bu klasördeki .env dosyasından (bkz. .env.example)
#   - durdurmak için Ctrl+C
#
# Çalıştırma (bu klasörde):
#   powershell -ExecutionPolicy Bypass -File baslat.ps1
# ya da baslat.bat dosyasına çift tıklayın.
# =====================================================================

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$KLASOR      = $PSScriptRoot
$LOG_KLASORU = Join-Path $KLASOR "logs"
$BEKLEME_SN  = 30

# --- ön denetimler: eksik bir şey varsa başlamadan söyle ---------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "HATA: node bulunamadi. Node.js kurulu ve PATH'te olmali." -ForegroundColor Red
    exit 1
}
if (-not (Test-Path (Join-Path $KLASOR ".env"))) {
    Write-Host "HATA: .env dosyasi yok." -ForegroundColor Red
    Write-Host "  Bu klasorde:  copy .env.example .env"
    Write-Host "  sonra .env icindeki PGPASSWORD satirini doldurun."
    exit 1
}
if (-not (Test-Path (Join-Path $KLASOR "node_modules"))) {
    Write-Host "HATA: paketler kurulu degil. Bu klasorde once:  npm install" -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force -Path $LOG_KLASORU | Out-Null

# Satırı ekrana ve o günün log dosyasına yazar.
# OneDrive gibi eşitleme programları dosyayı kısa süre kilitleyebilir:
# birkaç kez denenir, yine olmazsa yalnızca o log satırı atlanır
# (ekrandaki çıktı ve toplayıcının kendisi etkilenmez).
function Yaz([string]$satir) {
    Write-Host $satir
    $dosya = Join-Path $LOG_KLASORU ("collector-{0}.log" -f (Get-Date -Format "yyyy-MM-dd"))
    for ($deneme = 1; $deneme -le 5; $deneme++) {
        try {
            Add-Content -Path $dosya -Value $satir -Encoding UTF8 -ErrorAction Stop
            return
        } catch {
            Start-Sleep -Milliseconds 200
        }
    }
}
function Damga { Get-Date -Format "yyyy-MM-dd HH:mm:ss" }

Set-Location $KLASOR
$yenidenBaslatma = 0

while ($true) {
    if ($yenidenBaslatma -eq 0) {
        Yaz "[$(Damga)] toplayici baslatiliyor"
    } else {
        Yaz "[$(Damga)] toplayici yeniden baslatiliyor ($yenidenBaslatma. kez)"
    }

    # stderr de (çökme ayrıntısı) aynı akışa ve log dosyasına girer
    & node collector.js 2>&1 | ForEach-Object { Yaz "$_" }
    $kod = $LASTEXITCODE

    $yenidenBaslatma++
    Yaz "[$(Damga)] toplayici durdu (cikis kodu $kod), $BEKLEME_SN sn sonra yeniden baslatilacak"
    Start-Sleep -Seconds $BEKLEME_SN
}
