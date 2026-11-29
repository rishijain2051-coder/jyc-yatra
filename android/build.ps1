$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = 'C:\Android\jdk17'
$env:ANDROID_HOME = 'C:\Android\sdk'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"

$o = Get-CimInstance Win32_OperatingSystem
$free = $o.FreePhysicalMemory / 1MB
$commit = 100 - $o.FreeVirtualMemory * 100 / $o.TotalVirtualMemorySize
"RAM free {0:N1} GB; commit {1:N0}%" -f $free, $commit
if ($free -lt 4 -or $commit -ge 78) {
    Write-Host "Not enough memory for a Gradle build (need >= 4 GB free and commit < 78%). Aborting." -ForegroundColor Red
    exit 1
}

Set-Location $PSScriptRoot
.\gradlew.bat assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$dist = Join-Path $PSScriptRoot '..\dist'
New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item 'app\build\outputs\apk\release\app-release.apk' (Join-Path $dist 'JYC-Yatra.apk') -Force
"Built $((Resolve-Path (Join-Path $dist 'JYC-Yatra.apk')).Path)"
