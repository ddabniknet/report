<#
.SYNOPSIS
  One-shot SharePoint setup for the signals system.

.DESCRIPTION
  Signs in once as a Microsoft 365 administrator (device code), then:
    1. creates the private site "/sites/signali" (as a Microsoft 365 group site) if missing,
    2. creates the list and photo library (01-sharepoint.ps1),
    3. registers the API's Graph app with access to that site only (02-graph-app.ps1),
    4. writes all values into ..\api\local.settings.json (git-ignored).
  The client secret is written to that file only, never printed.

    .\setup-all.ps1 -TenantHost bulmaileu.sharepoint.com
#>
param(
  [Parameter(Mandatory)] [string] $TenantHost,
  [switch] $SkipApp
)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

if (-not (Get-Module -ListAvailable Microsoft.Graph.Authentication)) {
  Write-Host 'Installing Microsoft.Graph.Authentication module...'
  Install-Module Microsoft.Graph.Authentication -Scope CurrentUser -Force -AllowClobber
}
Import-Module Microsoft.Graph.Authentication

Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes @(
  'Sites.FullControl.All', 'Group.ReadWrite.All', 'Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All'
)
$ctx = Get-MgContext
Write-Host "Signed in as $($ctx.Account) (tenant $($ctx.TenantId))" -ForegroundColor Cyan

function Invoke-Graph($method, $uri, $body) {
  if ($null -ne $body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20 -Compress))
    return Invoke-MgGraphRequest -Method $method -Uri $uri -Body $bytes -ContentType 'application/json; charset=utf-8'
  }
  return Invoke-MgGraphRequest -Method $method -Uri $uri
}

$schema = [System.IO.File]::ReadAllText((Resolve-Path "$PSScriptRoot\schema.json"), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$nick = $schema.site.mailNickname
$siteUrl = "https://$TenantHost/sites/$nick"

# --- 1. Site ------------------------------------------------------------------------
$site = $null
try { $site = Invoke-Graph GET "$G/sites/${TenantHost}:/sites/$nick" } catch { }
if ($site) {
  Write-Host "Site exists: $($site.webUrl)"
} else {
  $group = (Invoke-Graph GET "$G/groups?`$filter=mailNickname eq '$nick'&`$select=id").value | Select-Object -First 1
  if (-not $group) {
    Write-Host "Creating private Microsoft 365 group site '$($schema.site.displayName)'..."
    $me = Invoke-Graph GET "$G/me?`$select=id"
    $group = Invoke-Graph POST "$G/groups" @{
      displayName          = $schema.site.displayName
      description          = $schema.site.description
      mailNickname         = $nick
      mailEnabled          = $true
      securityEnabled      = $false
      groupTypes           = @('Unified')
      visibility           = 'Private'
      'owners@odata.bind'  = @("$G/users/$($me.id)")
      'members@odata.bind' = @("$G/users/$($me.id)")
    }
  }
  Write-Host 'Waiting for SharePoint to provision the site (can take a few minutes)...'
  for ($i = 0; $i -lt 60 -and -not $site; $i++) {
    Start-Sleep -Seconds 10
    try { $site = Invoke-Graph GET "$G/groups/$($group.id)/sites/root" } catch { Write-Host '.' -NoNewline }
  }
  if (-not $site) { throw 'The site was not ready after 10 minutes. Run this script again later.' }
  $siteUrl = $site.webUrl
  Write-Host "`nSite ready: $siteUrl"
}
$siteUrl = $site.webUrl

# --- 2. Lists -------------------------------------------------------------------------
$sp = & "$PSScriptRoot\01-sharepoint.ps1" -SiteUrl $siteUrl -NoConnect | Select-Object -Last 1

# --- 3. Graph app ----------------------------------------------------------------------
$app = $null
if (-not $SkipApp) {
  $app = & "$PSScriptRoot\02-graph-app.ps1" -SiteUrl $siteUrl -NoConnect | Select-Object -Last 1
}

# --- 4. api/local.settings.json ----------------------------------------------------------
$settingsPath = Join-Path $PSScriptRoot '..\api\local.settings.json'
$samplePath = Join-Path $PSScriptRoot '..\api\local.settings.sample.json'
$src = if (Test-Path $settingsPath) { $settingsPath } else { $samplePath }
$settings = [System.IO.File]::ReadAllText((Resolve-Path $src), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$values = [ordered]@{ SP_SITE_ID = $sp.SP_SITE_ID; SP_LIST_ID = $sp.SP_LIST_ID; SP_DRIVE_ID = $sp.SP_DRIVE_ID }
if ($app) {
  $values.GRAPH_TENANT_ID = $app.GRAPH_TENANT_ID
  $values.GRAPH_CLIENT_ID = $app.GRAPH_CLIENT_ID
  $values.GRAPH_CLIENT_SECRET = $app.GRAPH_CLIENT_SECRET
}
foreach ($k in $values.Keys) { $settings.Values.$k = $values[$k] }
$json = $settings | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($settingsPath), $json, (New-Object System.Text.UTF8Encoding $false))

Write-Host ''
Write-Host '=== SharePoint setup complete ===' -ForegroundColor Green
Write-Host "Site:          $siteUrl"
Write-Host "SP_SITE_ID     $($sp.SP_SITE_ID)"
Write-Host "SP_LIST_ID     $($sp.SP_LIST_ID)"
Write-Host "SP_DRIVE_ID    $($sp.SP_DRIVE_ID)"
if ($app) {
  Write-Host "GRAPH_TENANT_ID $($app.GRAPH_TENANT_ID)"
  Write-Host "GRAPH_CLIENT_ID $($app.GRAPH_CLIENT_ID)"
  Write-Host "GRAPH_CLIENT_SECRET (saved, not shown; expires $($app.SecretExpires))"
}
Write-Host "Saved to api\local.settings.json"
