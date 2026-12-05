<#
.SYNOPSIS
  Categories update: adds the column "Подкатегория" to "Сигнали", refreshes the choices of
  "Категория" from shared/catalog.json and adds the new kinds (feedback, gdpr) to "Активност".
  One device-code sign-in. Safe to re-run.

    .\08-categories.ps1
#>
param([string] $SiteUrl = 'https://bulmaileu.sharepoint.com/sites/signali')
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

Import-Module Microsoft.Graph.Authentication
Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes 'Sites.Manage.All'
Write-Host "Signed in as $((Get-MgContext).Account)" -ForegroundColor Cyan

function Invoke-Graph($method, $uri, $body) {
  if ($null -ne $body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20 -Compress))
    return Invoke-MgGraphRequest -Method $method -Uri $uri -Body $bytes -ContentType 'application/json; charset=utf-8'
  }
  return Invoke-MgGraphRequest -Method $method -Uri $uri
}
function Read-Json($p) { [System.IO.File]::ReadAllText((Resolve-Path $p), [System.Text.Encoding]::UTF8) | ConvertFrom-Json }

# 1. Missing columns in "Сигнали" (Subcategory).
& "$PSScriptRoot\01-sharepoint.ps1" -SiteUrl $SiteUrl -NoConnect | Out-Null

$schema  = Read-Json "$PSScriptRoot\schema.json"
$catalog = Read-Json "$PSScriptRoot\..\shared\catalog.json"
$u = [Uri]$SiteUrl
$site = Invoke-Graph GET "$G/sites/$($u.Host):$($u.AbsolutePath.TrimEnd('/'))"
$lists = (Invoke-Graph GET "$G/sites/$($site.id)/lists?`$select=id,name").value

function Set-Choices($listName, $colName, $values) {
  $list = $lists | Where-Object { $_.name -eq $listName } | Select-Object -First 1
  if (-not $list) { Write-Warning "List $listName not found"; return }
  $col = (Invoke-Graph GET "$G/sites/$($site.id)/lists/$($list.id)/columns?`$select=id,name,choice").value | Where-Object { $_.name -eq $colName }
  if (-not $col) { Write-Warning "Column $colName not found in $listName"; return }
  $merged = @($col.choice.choices) + @($values) | Select-Object -Unique
  Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)/columns/$($col.id)" @{ choice = @{ allowTextEntry = $false; displayAs = 'dropDownMenu'; choices = @($merged) } } | Out-Null
  Write-Host "  $listName / $colName : $($merged.Count) choices"
}

# 2. Category choices (old names are kept so existing signals stay valid).
Set-Choices $schema.signalsList.name 'Category' @($catalog.categories | ForEach-Object { $_.name })
# 3. Activity kinds.
$kinds = ($schema.activityList.columns | Where-Object { $_.name -eq 'Kind' }).choices
Set-Choices $schema.activityList.name 'Kind' @($kinds)
Write-Host '=== Done ===' -ForegroundColor Green
