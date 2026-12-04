<#
.SYNOPSIS
  One sign-in for all SharePoint/Exchange changes of the signals system:
  new columns in "Сигнали" and "Потребители" (from schema.json) and the mailbox for codes and status emails.
    .\06-update-all.ps1
  Asks for two device codes: Microsoft Graph, then Exchange Online.
#>
param(
  [string] $SiteUrl = 'https://bulmaileu.sharepoint.com/sites/signali',
  [string] $Mailbox = 'noreply.report@ddabnik.net'
)
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.Graph.Authentication
Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes 'Sites.Manage.All', 'Application.Read.All'
Write-Host "Signed in as $((Get-MgContext).Account)" -ForegroundColor Cyan

Write-Host '--- Сигнали ---'
& "$PSScriptRoot\01-sharepoint.ps1" -SiteUrl $SiteUrl -NoConnect | Out-Null
Write-Host '--- Потребители ---'
& "$PSScriptRoot\04-users-list.ps1" -SiteUrl $SiteUrl -NoConnect
Write-Host '--- Mailbox ---'
& "$PSScriptRoot\05-mail.ps1" -Mailbox $Mailbox -NoConnect
