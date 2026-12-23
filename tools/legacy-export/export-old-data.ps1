# Saves everything in the old program's database (a SQL Server Compact .sdf file) as CSV files,
# then packs them into legacy-export.zip. Nothing is changed in the old database.
param(
  [string]$Database = '',
  [string]$OldProgramFolder = ''
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$core = Join-Path $here 'export-core.ps1'
$out = Join-Path $here 'legacy-export'

Write-Host ''
Write-Host '=== Saving the old program''s data ===' -ForegroundColor Cyan
Write-Host 'Nothing in the old database is changed. This only reads it.'
Write-Host ''

# ---- 1. the database file
if (-not $Database) {
  $guess = Join-Path $here 'MyDb.sdf'
  if (Test-Path $guess) { $Database = $guess }
}
if (-not $Database) { $Database = Read-Host 'Where is the database file? (type or paste the full path of the .sdf file)' }
$Database = $Database.Trim().Trim('"')
if (-not (Test-Path -LiteralPath $Database)) {
  Write-Host ('I cannot find the file: ' + $Database) -ForegroundColor Red
  exit 1
}
$Database = (Resolve-Path -LiteralPath $Database).Path
Write-Host ('Database: ' + $Database)

# ---- 2. the password
Write-Host ''
$secure = Read-Host 'Password of the database (just press Enter if it has none)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$env:BLAZE_SDF_PW = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

# ---- 3. find copies of the database engine (System.Data.SqlServerCe.dll)
Write-Host ''
Write-Host 'Looking for the database engine on this computer (this can take a minute)...'
$found = New-Object System.Collections.ArrayList
function Find-Engine([string]$root) {
  if ($root -and (Test-Path -LiteralPath $root)) {
    Get-ChildItem -LiteralPath $root -Recurse -Filter 'System.Data.SqlServerCe.dll' -ErrorAction SilentlyContinue | ForEach-Object { [void]$found.Add($_.FullName) }
  }
}
Find-Engine $OldProgramFolder
Find-Engine (Split-Path -Parent $Database)
Find-Engine (Join-Path $env:ProgramFiles 'Microsoft SQL Server Compact Edition')
if (${env:ProgramFiles(x86)}) { Find-Engine (Join-Path ${env:ProgramFiles(x86)} 'Microsoft SQL Server Compact Edition') }
Find-Engine $env:ProgramFiles
if (${env:ProgramFiles(x86)}) { Find-Engine ${env:ProgramFiles(x86)} }
$engines = @($found | Select-Object -Unique)
if ($engines.Count -eq 0) {
  Write-Host 'I did not find it automatically.' -ForegroundColor Yellow
  $folder = Read-Host 'Where is the old program installed? (type or paste its folder, for example C:\OldProgram)'
  Find-Engine ($folder.Trim().Trim('"'))
  $engines = @($found | Select-Object -Unique)
}
if ($engines.Count -eq 0) {
  Write-Host ''
  Write-Host 'This computer does not have the SQL Server Compact engine.' -ForegroundColor Red
  Write-Host 'Install "Microsoft SQL Server Compact 3.5 Service Pack 2" (a free download from Microsoft; choose the one for your Windows: 32-bit or 64-bit)'
  Write-Host 'and run this again. If you cannot, install it on the shop computer where the old program runs, or tell me and we will find another way.'
  exit 1
}
Write-Host ('Found ' + $engines.Count + ' copy/copies of the engine.')

# ---- 4. try each engine, in a fresh PowerShell each time (a PowerShell session can only load one engine)
$hosts = @()
$native = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$wow = Join-Path $env:WINDIR 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
$sysnative = Join-Path $env:WINDIR 'sysnative\WindowsPowerShell\v1.0\powershell.exe'
if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) { $native = $sysnative }
foreach ($p in @($wow, $native)) { if ((Test-Path -LiteralPath $p) -and ($hosts -notcontains $p)) { $hosts += $p } }

$ok = $false
$problems = @()
foreach ($dll in $engines) {
  foreach ($h in $hosts) {
    if ($ok) { break }
    if (Test-Path $out) { Remove-Item -Recurse -Force $out }
    Write-Host ('Trying: ' + $dll)
    $lines = & $h -NoProfile -ExecutionPolicy Bypass -File $core -Dll $dll -Database $Database -OutDir $out 2>&1
    $code = $LASTEXITCODE
    $text = ($lines | ForEach-Object { [string]$_ }) -join "`n"
    if ($code -eq 0) {
      $text -split "`n" | Where-Object { $_ -like 'OPENED:*' -or $_ -like 'EXPORTED:*' } | ForEach-Object { Write-Host ('  ' + $_) }
      $ok = $true
    } else {
      $first = ($text -split "`n" | Where-Object { $_ -like '*FAILED*' } | Select-Object -First 1)
      if (-not $first) { $first = ($text -split "`n" | Select-Object -First 1) }
      $problems += ($dll + ' -> ' + $first)
    }
  }
  if ($ok) { break }
}
$env:BLAZE_SDF_PW = $null

if (-not $ok) {
  Write-Host ''
  Write-Host 'Could not open the database.' -ForegroundColor Red
  $problems | Select-Object -Unique | ForEach-Object { Write-Host ('  ' + $_) }
  Write-Host ''
  $allText = ($problems -join ' ')
  if ($allText -match '(?i)password') {
    Write-Host 'The database needs a password, and the one given (or an empty one) is not right.' -ForegroundColor Yellow
    Write-Host 'Programs like this often have the password built in, so nobody ever types it. To find it:'
    Write-Host '  1. On the computer where the old program runs, right-click its desktop icon -> "Open file location".'
    Write-Host '  2. Put everything in that folder (the .exe, .dll and .config files; NOT the data) into one zip file and send it to me.'
    Write-Host '     I will look inside it for the password. (A .config file, if there is one, often shows it in Notepad: search for Password.)'
  } else {
    Write-Host 'The most common reasons: the engine version does not match the database, or the engine is not installed correctly.'
    Write-Host 'Copy the lines above and send them to me.'
  }
  exit 1
}

# ---- 5. pack it up
$zip = Join-Path $here 'legacy-export.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip -Force
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
Write-Host ('The file to send is:  ' + $zip)
Write-Host 'It contains your real business records: send it only to the person helping you, and do not put it on GitHub.'
