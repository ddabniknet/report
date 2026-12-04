<#
.SYNOPSIS
  Loyalty / community update: creates the SharePoint list "Активност" (confirmations, comments,
  follows, points history, reply templates), adds the new columns to "Сигнали" and "Потребители"
  and writes SP_ACTIVITY_LIST_ID into ..\api\local.settings.json. One device-code sign-in. Safe to re-run.

    .\07-activity-list.ps1
#>
param([string] $SiteUrl = 'https://bulmaileu.sharepoint.com/sites/signali', [switch] $NoConnect)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

Import-Module Microsoft.Graph.Authentication
if (-not $NoConnect) { Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes 'Sites.Manage.All' }
Write-Host "Signed in as $((Get-MgContext).Account)" -ForegroundColor Cyan

function Invoke-Graph($method, $uri, $body) {
  if ($null -ne $body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20 -Compress))
    return Invoke-MgGraphRequest -Method $method -Uri $uri -Body $bytes -ContentType 'application/json; charset=utf-8'
  }
  return Invoke-MgGraphRequest -Method $method -Uri $uri
}
function Read-Utf8($p) { [System.IO.File]::ReadAllText((Resolve-Path $p), [System.Text.Encoding]::UTF8) }
function Write-Utf8($p, $text) { [System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($p), $text, (New-Object System.Text.UTF8Encoding $false)) }

function New-ColumnDef($c) {
  $def = [ordered]@{ name = $c.name; displayName = $c.displayName }
  if ($c.indexed) { $def.indexed = $true }
  switch ($c.type) {
    'text'    { $def.text = @{ allowMultipleLines = $false; maxLength = 255 } }
    'note'    { $def.text = @{ allowMultipleLines = $true; linesForEditing = 6; textType = 'plain' } }
    'number'  { $def.number = @{ decimalPlaces = 'none' } }
    'boolean' { $def.boolean = @{} }
    'choice'  { $def.choice = @{ allowTextEntry = $false; displayAs = 'dropDownMenu'; choices = @($c.choices) } }
  }
  return $def
}

$spec = (Read-Utf8 "$PSScriptRoot\schema.json" | ConvertFrom-Json).activityList
$u = [Uri]$SiteUrl
$site = Invoke-Graph GET "$G/sites/$($u.Host):$($u.AbsolutePath.TrimEnd('/'))"

$list = (Invoke-Graph GET "$G/sites/$($site.id)/lists?`$select=id,name").value | Where-Object { $_.name -eq $spec.name } | Select-Object -First 1
if (-not $list) {
  Write-Host 'Creating list Activity...'
  $list = Invoke-Graph POST "$G/sites/$($site.id)/lists" @{
    displayName = $spec.name
    description = $spec.description
    list        = @{ template = 'genericList' }
    columns     = @($spec.columns | ForEach-Object { New-ColumnDef $_ })
  }
} else {
  $cols = (Invoke-Graph GET "$G/sites/$($site.id)/lists/$($list.id)/columns?`$select=name").value.name
  foreach ($c in $spec.columns) {
    if ($cols -notcontains $c.name) { Invoke-Graph POST "$G/sites/$($site.id)/lists/$($list.id)/columns" (New-ColumnDef $c) | Out-Null; Write-Host "  added $($c.name)" }
  }
}
Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)" @{ displayName = $spec.displayName } | Out-Null
$cols = (Invoke-Graph GET "$G/sites/$($site.id)/lists/$($list.id)/columns?`$select=id,name,displayName").value
foreach ($c in $spec.columns) {
  $col = $cols | Where-Object { $_.name -eq $c.name }
  if ($col -and $col.displayName -ne $c.displayName) { Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)/columns/$($col.id)" @{ displayName = $c.displayName } | Out-Null }
}
$title = $cols | Where-Object { $_.name -eq 'Title' }
Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)/columns/$($title.id)" @{ displayName = $spec.titleDisplayName; indexed = $true } | Out-Null

$apiSettings = "$PSScriptRoot\..\api\local.settings.json"
$s = Read-Utf8 $apiSettings | ConvertFrom-Json
$s.Values | Add-Member -NotePropertyName SP_ACTIVITY_LIST_ID -NotePropertyValue $list.id -Force
Write-Utf8 $apiSettings ($s | ConvertTo-Json -Depth 5)
Write-Host "Activity list: $($list.id)"

# New columns in the other two lists (both scripts only add what is missing).
& "$PSScriptRoot\01-sharepoint.ps1" -SiteUrl $SiteUrl -NoConnect | Out-Null
& "$PSScriptRoot\04-users-list.ps1" -SiteUrl $SiteUrl -NoConnect
Write-Host "=== Done === SP_ACTIVITY_LIST_ID $($list.id)" -ForegroundColor Green
