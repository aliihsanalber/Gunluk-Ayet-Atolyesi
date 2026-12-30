# APK icin sabit imza anahtari uretir, GitHub gizli degeri (AYET_KEYSTORE_B64) olarak yukler
# ve APK derlemesini baslatir. Anahtar varsa yeniden uretmez. Yedek: %USERPROFILE%\.android-imza
param([string]$Klasor = "$env:USERPROFILE\.android-imza\ayet-atolyesi", [switch]$YuklemeYok)
$ErrorActionPreference = 'Stop'
$repo = 'aliihsanalber/Gunluk-Ayet-Atolyesi'
$openssl = 'C:\Program Files\Git\usr\bin\openssl.exe'
if (-not (Test-Path $openssl)) { $openssl = 'C:\Program Files\Git\mingw64\bin\openssl.exe' }
if (-not (Test-Path $openssl)) { throw 'openssl bulunamadi (Git for Windows gerekli).' }
$ks = Join-Path $Klasor 'ayet-imza.p12'
if (-not (Test-Path $ks)) {
  New-Item -ItemType Directory -Force $Klasor | Out-Null
  $key = Join-Path $Klasor 'gecici-key.pem'; $crt = Join-Path $Klasor 'gecici-crt.pem'
  $ErrorActionPreference = 'Continue'  # openssl ilerlemeyi stderr'e yazar
  & $openssl req -x509 -newkey rsa:2048 -nodes -days 10000 -subj '/CN=Ayet Atolyesi' -keyout $key -out $crt 2>$null
  & $openssl pkcs12 -export -inkey $key -in $crt -name androiddebugkey -passout pass:android -out $ks
  $ErrorActionPreference = 'Stop'
  Remove-Item $key, $crt -ErrorAction SilentlyContinue
  if (-not (Test-Path $ks)) { throw 'Anahtar uretilemedi.' }
  Write-Host "Yeni anahtar: $ks"
} else { Write-Host "Mevcut anahtar kullaniliyor: $ks" }
if ($YuklemeYok) { return }
[Convert]::ToBase64String([IO.File]::ReadAllBytes($ks)) | gh secret set AYET_KEYSTORE_B64 -R $repo
if ($LASTEXITCODE -ne 0) { throw 'GitHub gizli degeri yazilamadi (gh auth status ile oturumu kontrol edin).' }
gh workflow run android-apk.yml -R $repo
if ($LASTEXITCODE -ne 0) { throw 'APK derlemesi baslatilamadi.' }
Write-Host "Tamam. Derleme 2-3 dakika surer. $Klasor klasorunu yedekleyin: anahtar kaybolursa yeni surumler eskisinin uzerine kurulamaz."
