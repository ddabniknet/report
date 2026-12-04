<#
.SYNOPSIS
  Lets the signals API send email (registration codes, password reset) from ONE mailbox only,
  using Exchange Online "RBAC for Applications" - the app gets no tenant-wide mail permission.

    .\05-mail.ps1 -Mailbox signali@bulmail.eu

  The mailbox must exist (a shared mailbox is fine and needs no licence).
  Writes MAIL_FROM into ..\api\local.settings.json. Safe to re-run.
#>
param(
  [Parameter(Mandatory)] [string] $Mailbox,
  [string] $AppId,
  [string] $ServicePrincipalId,
  [string] $DisplayName = 'DDabnik.NET Signali (noreply)',
  [switch] $NoConnect
)
$ErrorActionPreference = 'Stop'
function Read-Utf8($p) { [System.IO.File]::ReadAllText((Resolve-Path $p), [System.Text.Encoding]::UTF8) }
function Write-Utf8($p, $text) { [System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($p), $text, (New-Object System.Text.UTF8Encoding $false)) }

$apiSettings = "$PSScriptRoot\..\api\local.settings.json"
$settings = Read-Utf8 $apiSettings | ConvertFrom-Json
if (-not $AppId) { $AppId = $settings.Values.GRAPH_CLIENT_ID }

# Object id of the app's service principal in Entra. With -ServicePrincipalId, Microsoft Graph is not
# loaded at all: in Windows PowerShell 5.1 the Graph and Exchange modules ship conflicting MSAL versions.
if ($ServicePrincipalId) { $sp = [pscustomobject]@{ id = $ServicePrincipalId } } else {
  Import-Module Microsoft.Graph.Authentication
  if (-not $NoConnect) { Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes 'Application.Read.All' }
  $sp = (Invoke-MgGraphRequest GET "https://graph.microsoft.com/v1.0/servicePrincipals?`$filter=appId eq '$AppId'&`$select=id,displayName").value[0]
}
if (-not $sp){ throw "Service principal for $AppId not found." }

Import-Module ExchangeOnlineManagement
# Device-code sign-in needs PowerShell 7; Windows PowerShell 5.1 signs in through the browser (-DisableWAM: the
# Windows broker fails without a console window).
if ($PSVersionTable.PSVersion.Major -ge 7) { Connect-ExchangeOnline -Device -ShowBanner:$false } else { Connect-ExchangeOnline -ShowBanner:$false -DisableWAM }
$mbx = Get-EXOMailbox -Identity $Mailbox -ErrorAction SilentlyContinue
if (-not $mbx) {
  Write-Host "Creating shared mailbox $Mailbox..."
  $alias = ($Mailbox -split '@')[0] -replace '[^a-zA-Z0-9]', ''
  New-Mailbox -Shared -Name $alias -DisplayName $DisplayName -Alias $alias -PrimarySmtpAddress $Mailbox | Out-Null
  Start-Sleep -Seconds 20
  $mbx = Get-EXOMailbox -Identity $Mailbox
}
$scopeName = 'Signals API - mailbox'

if (-not (Get-ServicePrincipal -Identity $sp.id -ErrorAction SilentlyContinue)) {
  New-ServicePrincipal -AppId $AppId -ObjectId $sp.id -DisplayName 'Signals API' | Out-Null
}
$filter = "PrimarySmtpAddress -eq '$($mbx.PrimarySmtpAddress)'"
if (Get-ManagementScope -Identity $scopeName -ErrorAction SilentlyContinue) {
  Set-ManagementScope -Identity $scopeName -RecipientRestrictionFilter $filter
} else {
  New-ManagementScope -Name $scopeName -RecipientRestrictionFilter $filter | Out-Null
}
$existing = Get-ManagementRoleAssignment -RoleAssignee $sp.id -Role 'Application Mail.Send' -ErrorAction SilentlyContinue
if (-not $existing) {
  New-ManagementRoleAssignment -App $sp.id -Role 'Application Mail.Send' -CustomResourceScope $scopeName | Out-Null
}
Test-ServicePrincipalAuthorization -Identity $sp.id -Resource $mbx.PrimarySmtpAddress | Format-Table RoleName, InScope -AutoSize

$settings.Values | Add-Member -NotePropertyName MAIL_FROM -NotePropertyValue ([string]$mbx.PrimarySmtpAddress) -Force
Write-Utf8 $apiSettings ($settings | ConvertTo-Json -Depth 5)
Write-Host "=== Done === MAIL_FROM $($mbx.PrimarySmtpAddress) (permission may take up to 1 hour to apply)" -ForegroundColor Green
