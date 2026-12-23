# Worker script: opens ONE database file with ONE copy of the SQL Server Compact engine and writes every table to CSV.
# (Started by export-old-data.ps1; you normally never run this one yourself.)
param(
  [Parameter(Mandatory = $true)][string]$Dll,
  [Parameter(Mandatory = $true)][string]$Database,
  [Parameter(Mandatory = $true)][string]$OutDir
)
$ErrorActionPreference = 'Stop'
$inv = [System.Globalization.CultureInfo]::InvariantCulture

try {
  Add-Type -Path $Dll
} catch {
  Write-Output ('LOAD-FAILED: ' + $_.Exception.Message)
  exit 3
}

$builder = New-Object System.Data.SqlServerCe.SqlCeConnectionStringBuilder
$builder.DataSource = $Database
if ($env:BLAZE_SDF_PW) { $builder.Password = $env:BLAZE_SDF_PW }
$conn = New-Object System.Data.SqlServerCe.SqlCeConnection($builder.ConnectionString)
try {
  $conn.Open()
} catch {
  $msg = $_.Exception.Message
  if ($_.Exception.InnerException) { $msg = $msg + ' / ' + $_.Exception.InnerException.Message }
  Write-Output ('OPEN-FAILED: ' + $msg)
  exit 2
}

function Format-Value($v) {
  if ($null -eq $v -or $v -is [System.DBNull]) { return '' }
  if ($v -is [datetime]) { return $v.ToString('yyyy-MM-dd HH:mm:ss', $inv) }
  if ($v -is [byte[]]) { return 'base64:' + [Convert]::ToBase64String($v) }
  if ($v -is [bool]) { if ($v) { return '1' } else { return '0' } }
  if ($v -is [System.IFormattable]) { return $v.ToString($null, $inv) }
  return [string]$v
}
function Csv-Field([string]$s) {
  if ($s -match '[",\r\n]') { return '"' + $s.Replace('"', '""') + '"' }
  return $s
}
function Safe-FileName([string]$s) {
  return ($s -replace '[^A-Za-z0-9_\-]', '_')
}

$utf8Bom = New-Object System.Text.UTF8Encoding($true)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Write-Output ('OPENED: engine ' + $conn.ServerVersion)

# Runs one query and writes all its rows to a CSV file (header row = column names). Returns the number of rows.
function Write-Query([string]$sql, [string]$file) {
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = $sql
  $r = $cmd.ExecuteReader()
  $w = New-Object System.IO.StreamWriter((Join-Path $OutDir $file), $false, $utf8Bom)
  $n = 0
  try {
    $head = @()
    for ($i = 0; $i -lt $r.FieldCount; $i++) { $head += (Csv-Field $r.GetName($i)) }
    $w.WriteLine(($head -join ','))
    while ($r.Read()) {
      $cells = @()
      for ($i = 0; $i -lt $r.FieldCount; $i++) { $cells += (Csv-Field (Format-Value $r.GetValue($i))) }
      $w.WriteLine(($cells -join ','))
      $n++
    }
  } finally {
    $r.Close()
    $w.Close()
  }
  return $n
}

# ---- which tables are there
$tables = @()
$cmd = $conn.CreateCommand()
$cmd.CommandText = "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'TABLE'"
$r = $cmd.ExecuteReader()
while ($r.Read()) { $tables += $r.GetString(0) }
$r.Close()

# ---- the structure: columns, keys, relations (shows how the tables connect)
foreach ($view in @('COLUMNS', 'TABLE_CONSTRAINTS', 'KEY_COLUMN_USAGE', 'INDEXES', 'REFERENTIAL_CONSTRAINTS')) {
  try {
    [void](Write-Query ('SELECT * FROM INFORMATION_SCHEMA.' + $view) ('_schema_' + $view.ToLower() + '.csv'))
  } catch {
    Write-Output ('NOTE: could not read the structure view ' + $view + ': ' + $_.Exception.Message)
  }
}

# ---- the data: one CSV per table
$summary = @()
foreach ($t in ($tables | Sort-Object)) {
  $n = Write-Query ('SELECT * FROM [' + $t.Replace(']', ']]') + ']') ('table_' + (Safe-FileName $t) + '.csv')
  $summary += ($t + ': ' + $n + ' rows')
  Write-Output ('EXPORTED: ' + $t + ' (' + $n + ' rows)')
}
$summary | Set-Content -Path (Join-Path $OutDir '_summary.txt') -Encoding UTF8
$conn.Close()
exit 0
