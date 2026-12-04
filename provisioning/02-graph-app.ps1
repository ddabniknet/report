<#
.SYNOPSIS
  Registers the back-end app that the Azure Function uses to write to SharePoint.

.DESCRIPTION
  Run once, as a Global Administrator (or Application Administrator +
  SharePoint Administrator) of the Microsoft 365 tenant:
    .\02-graph-app.ps1 -SiteUrl https://<tenant>.sharepoint.com/sites/signali

  The app gets the Graph application permission Sites.Selected, which by itself
  grants access to nothing; the script then grants it 'write' on this ONE site.
  Prints GRAPH_TENANT_ID, GRAPH_CLIENT_ID and a new GRAPH_CLIENT_SECRET
  (shown only once - store it straight into the Function app settings).
#>
param(
  [Parameter(Mandatory)] [string] $SiteUrl,
  [int] $SecretMonths = 24,
  [switch] $NoConnect
)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'
$GraphAppId = '00000003-0000-0000-c000-000000000000'

if (-not (Get-Module -ListAvailable Microsoft.Graph.Authentication)) {
  Install-Module Microsoft.Graph.Authentication -Scope CurrentUser -Force -AllowClobber
}
Import-Module Microsoft.Graph.Authentication
if (-not $NoConnect) { Connect-MgGraph -NoWelcome -Scopes 'Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All', 'Sites.FullControl.All' }

function Invoke-Graph($method, $uri, $body) {
  if ($null -ne $body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20 -Compress))
    return Invoke-MgGraphRequest -Method $method -Uri $uri -Body $bytes -ContentType 'application/json; charset=utf-8'
  }
  return Invoke-MgGraphRequest -Method $method -Uri $uri
}

$schema = [System.IO.File]::ReadAllText((Resolve-Path "$PSScriptRoot\schema.json"), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$name = $schema.graphApp.displayName
$tenantId = (Get-MgContext).TenantId

# --- Graph's Sites.Selected app role ------------------------------------------
$graphSp = (Invoke-Graph GET "$G/servicePrincipals?`$filter=appId eq '$GraphAppId'&`$select=id,appRoles").value[0]
$role = $graphSp.appRoles | Where-Object { $_.value -eq 'Sites.Selected' -and $_.allowedMemberTypes -contains 'Application' }

# --- App registration + service principal ---------------------------------------
$app = (Invoke-Graph GET "$G/applications?`$filter=displayName eq '$name'").value | Select-Object -First 1
if (-not $app) {
  Write-Host "Creating app registration '$name'..."
  $app = Invoke-Graph POST "$G/applications" @{
    displayName            = $name
    signInAudience         = 'AzureADMyOrg'
    requiredResourceAccess = @(@{
      resourceAppId  = $GraphAppId
      resourceAccess = @(@{ id = $role.id; type = 'Role' })
    })
  }
}
$sp = (Invoke-Graph GET "$G/servicePrincipals?`$filter=appId eq '$($app.appId)'").value | Select-Object -First 1
if (-not $sp) { $sp = Invoke-Graph POST "$G/servicePrincipals" @{ appId = $app.appId } }

# --- Admin consent for Sites.Selected -------------------------------------------
$assigned = (Invoke-Graph GET "$G/servicePrincipals/$($sp.id)/appRoleAssignments").value |
  Where-Object { $_.appRoleId -eq $role.id }
if (-not $assigned) {
  Write-Host 'Granting admin consent for Sites.Selected...'
  Invoke-Graph POST "$G/servicePrincipals/$($graphSp.id)/appRoleAssignedTo" @{
    principalId = $sp.id; resourceId = $graphSp.id; appRoleId = $role.id
  } | Out-Null
}

# --- Write access to this one site ----------------------------------------------
$u = [Uri]$SiteUrl
$site = Invoke-Graph GET "$G/sites/$($u.Host):$($u.AbsolutePath.TrimEnd('/'))"
$perms = (Invoke-Graph GET "$G/sites/$($site.id)/permissions").value
$has = $perms | Where-Object { $_.grantedToIdentitiesV2.application.id -contains $app.appId -or $_.grantedToIdentities.application.id -contains $app.appId }
if (-not $has) {
  Write-Host "Granting 'write' on $SiteUrl ..."
  Invoke-Graph POST "$G/sites/$($site.id)/permissions" @{
    roles = @('write')
    grantedToIdentities = @(@{ application = @{ id = $app.appId; displayName = $name } })
  } | Out-Null
}

# --- Client secret ----------------------------------------------------------------
$secret = Invoke-Graph POST "$G/applications/$($app.id)/addPassword" @{
  passwordCredential = @{ displayName = 'azure-function'; endDateTime = (Get-Date).AddMonths($SecretMonths).ToUniversalTime().ToString('o') }
}

if ($NoConnect) {
  return [pscustomobject]@{ GRAPH_TENANT_ID = $tenantId; GRAPH_CLIENT_ID = $app.appId; GRAPH_CLIENT_SECRET = $secret.secretText; SecretExpires = $secret.endDateTime }
}
Write-Host ''
Write-Host 'Done. Put these in the Azure Function app settings:' -ForegroundColor Green
Write-Host "GRAPH_TENANT_ID     = $tenantId"
Write-Host "GRAPH_CLIENT_ID     = $($app.appId)"
Write-Host "GRAPH_CLIENT_SECRET = $($secret.secretText)"
Write-Host "(The secret expires $($secret.endDateTime). It is not shown again.)" -ForegroundColor Yellow
