<#
.SYNOPSIS
  Creates the SharePoint list "Signals" and the photo library on an existing site.

.DESCRIPTION
  Run once, as a SharePoint / Microsoft 365 administrator:
    .\01-sharepoint.ps1 -SiteUrl https://<tenant>.sharepoint.com/sites/signali

  Safe to re-run: existing lists and columns are left as they are.
  Prints SP_SITE_ID, SP_LIST_ID and SP_DRIVE_ID for the Azure Function settings.
  (This file is ASCII on purpose; Bulgarian text comes from schema.json and
  ../shared/catalog.json so Windows PowerShell 5.1 does not garble it.)
#>
param(
  [Parameter(Mandatory)] [string] $SiteUrl,
  [switch] $NoConnect
)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

if (-not (Get-Module -ListAvailable Microsoft.Graph.Authentication)) {
  Write-Host 'Installing Microsoft.Graph.Authentication module...'
  Install-Module Microsoft.Graph.Authentication -Scope CurrentUser -Force -AllowClobber
}
Import-Module Microsoft.Graph.Authentication
if (-not $NoConnect) { Connect-MgGraph -Scopes 'Sites.Manage.All' -NoWelcome }

function Read-Json($path) {
  [System.IO.File]::ReadAllText((Resolve-Path $path), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
}
function Invoke-Graph($method, $uri, $body) {
  if ($null -ne $body) {
    $json = $body | ConvertTo-Json -Depth 20 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    return Invoke-MgGraphRequest -Method $method -Uri $uri -Body $bytes -ContentType 'application/json; charset=utf-8'
  }
  return Invoke-MgGraphRequest -Method $method -Uri $uri
}

$schema  = Read-Json "$PSScriptRoot\schema.json"
$catalog = Read-Json "$PSScriptRoot\..\shared\catalog.json"

# --- Site -------------------------------------------------------------------
$u = [Uri]$SiteUrl
$site = Invoke-Graph GET "$G/sites/$($u.Host):$($u.AbsolutePath.TrimEnd('/'))"
Write-Host "Site: $($site.displayName)  ($($site.id))" -ForegroundColor Cyan

$existing = (Invoke-Graph GET "$G/sites/$($site.id)/lists?`$select=id,name,displayName").value

# --- Column definitions -----------------------------------------------------
function New-ColumnDef($c) {
  $def = [ordered]@{ name = $c.name; displayName = $c.displayName }
  if ($c.indexed) { $def.indexed = $true }
  switch ($c.type) {
    'text'    { $def.text = @{ allowMultipleLines = $false; maxLength = 255 } }
    'note'    { $def.text = @{ allowMultipleLines = $true; linesForEditing = 6; textType = 'plain' } }
    'number'  { $def.number = @{ decimalPlaces = 'automatic' } }
    'boolean' { $def.boolean = @{} }
    'choice'  {
      $values = switch ($c.source) {
        'categories'  { @($catalog.categories | ForEach-Object { $_.name }) }
        'settlements' { @($catalog.settlements) }
        'statuses'    { @($catalog.statuses | ForEach-Object { $_.name }) }
        'inline'      { @($c.choices) }
      }
      $def.choice = @{ allowTextEntry = $false; displayAs = 'dropDownMenu'; choices = $values }
      if ($c.defaultFirst) { $def.defaultValue = @{ value = $values[0] } }
    }
  }
  return $def
}

# --- Signals list -----------------------------------------------------------
$spec = $schema.signalsList
$list = $existing | Where-Object { $_.name -eq $spec.name } | Select-Object -First 1
if (-not $list) {
  Write-Host 'Creating list Signals...'
  $list = Invoke-Graph POST "$G/sites/$($site.id)/lists" @{
    displayName = $spec.name
    description = $spec.description
    list        = @{ template = 'genericList' }
    columns     = @($spec.columns | ForEach-Object { New-ColumnDef $_ })
  }
  Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)" @{ displayName = $spec.displayName } | Out-Null
} else {
  Write-Host 'List Signals exists - adding any missing columns.'
  $cols = (Invoke-Graph GET "$G/sites/$($site.id)/lists/$($list.id)/columns?`$select=name").value.name
  foreach ($c in $spec.columns) {
    if ($cols -notcontains $c.name) {
      Write-Host "  + $($c.name)"
      Invoke-Graph POST "$G/sites/$($site.id)/lists/$($list.id)/columns" (New-ColumnDef $c) | Out-Null
    }
  }
}
$title = (Invoke-Graph GET "$G/sites/$($site.id)/lists/$($list.id)/columns?`$select=id,name").value |
  Where-Object { $_.name -eq 'Title' }
if ($title) {
  Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($list.id)/columns/$($title.id)" @{ displayName = $spec.titleDisplayName } | Out-Null
}

# --- Photo library ----------------------------------------------------------
$lib = $schema.photoLibrary
$photos = $existing | Where-Object { $_.name -eq $lib.name } | Select-Object -First 1
if (-not $photos) {
  Write-Host 'Creating library SignalPhotos...'
  $photos = Invoke-Graph POST "$G/sites/$($site.id)/lists" @{
    displayName = $lib.name
    description = $lib.description
    list        = @{ template = 'documentLibrary' }
  }
  Invoke-Graph PATCH "$G/sites/$($site.id)/lists/$($photos.id)" @{ displayName = $lib.displayName } | Out-Null
}
$drive = Invoke-Graph GET "$G/sites/$($site.id)/lists/$($photos.id)/drive?`$select=id"

Write-Host ''
Write-Host 'Done. Put these in the Azure Function app settings:' -ForegroundColor Green
Write-Host "SP_SITE_ID  = $($site.id)"
Write-Host "SP_LIST_ID  = $($list.id)"
Write-Host "SP_DRIVE_ID = $($drive.id)"

[pscustomobject]@{ SP_SITE_ID = $site.id; SP_LIST_ID = $list.id; SP_DRIVE_ID = $drive.id; SiteWebUrl = $site.webUrl }
