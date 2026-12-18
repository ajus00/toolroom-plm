# Build the Windows desktop program. Needs Node.js 20+ and Go 1.22+.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$v = (Get-Content ..\project.json | ConvertFrom-Json).version
Push-Location ..\web; npm ci --no-audit --no-fund; npm run build; Pop-Location
if (Test-Path web) { Remove-Item web -Recurse -Force }
Copy-Item ..\web\dist web -Recurse
$env:GOOS = "windows"; $env:GOARCH = "amd64"; $env:CGO_ENABLED = "0"
go build -trimpath -ldflags "-s -w -H windowsgui -X main.version=$v" -o ToolroomPLM-windows-x64.exe .
Write-Host "Built ToolroomPLM-windows-x64.exe ($v)"
