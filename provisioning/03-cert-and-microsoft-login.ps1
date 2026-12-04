<#
.SYNOPSIS
  (1) Adds a certificate credential to the Graph back-end app (this tenant blocks client secrets).
  (2) Creates the "Sign in with Microsoft" app for citizens (personal + work/school accounts).

    .\03-cert-and-microsoft-login.ps1 -CertPath ..\.secrets\graph-app.crt

  Writes GRAPH_CERT_THUMBPRINT and MS_CLIENT_ID into ..\api\local.settings.json and
  VITE_MS_CLIENT_ID into ..\web\.env.local. Bulgarian names come from schema.json.
#>
param(
  [Parameter(Mandatory)] [string] $CertPath,
  [string[]] $RedirectUris = @('https://report.ddabnik.net/', 'http://localhost:5173/')
)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

Import-Module Microsoft.Graph.Authentication
Connect-MgGraph -UseDeviceCode -NoWelcome -ContextScope Process -Scopes 'Application.ReadWrite.All', 'Policy.Read.All'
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

$schema = Read-Utf8 "$PSScriptRoot\schema.json" | ConvertFrom-Json

# --- 1. Certificate on the Graph back-end app ------------------------------------------
$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 (Resolve-Path $CertPath).Path
$graphApp = (Invoke-Graph GET "$G/applications?`$filter=displayName eq '$($schema.graphApp.displayName)'&`$select=id,appId,keyCredentials").value | Select-Object -First 1
if (-not $graphApp) { throw "App '$($schema.graphApp.displayName)' not found. Run setup-all.ps1 first." }

# The back-end app uses only the certificate this script uploads (replaces any earlier one).
$keys = @(@{
  type        = 'AsymmetricX509Cert'
  usage       = 'Verify'
  key         = [Convert]::ToBase64String($cert.RawData)
  displayName = 'CN=signals-api-graph'
})
Write-Host 'Uploading certificate to the Graph back-end app...'
Invoke-Graph PATCH "$G/applications/$($graphApp.id)" @{ keyCredentials = $keys } | Out-Null
Write-Host "  thumbprint $($cert.Thumbprint), expires $($cert.NotAfter.ToString('yyyy-MM-dd'))"

# --- 2. "Sign in with Microsoft" app --------------------------------------------------------
$loginName = $schema.microsoftLogin.displayName
$login = (Invoke-Graph GET "$G/applications?`$filter=displayName eq '$loginName'").value | Select-Object -First 1
$scopeId = [guid]::NewGuid().ToString()
if (-not $login) {
  Write-Host "Creating app '$loginName'..."
  $login = Invoke-Graph POST "$G/applications" @{
    displayName    = $loginName
    signInAudience = 'AzureADandPersonalMicrosoftAccount'
    spa            = @{ redirectUris = $RedirectUris }
    api            = @{
      requestedAccessTokenVersion = 2
      oauth2PermissionScopes = @(@{
        id = $scopeId; value = 'Signals.Write'; type = 'User'; isEnabled = $true
        adminConsentDisplayName = 'Submit signals'; adminConsentDescription = 'Submit and view your own signals.'
        userConsentDisplayName  = $schema.microsoftLogin.consentName
        userConsentDescription  = $schema.microsoftLogin.consentDescription
      })
    }
    optionalClaims = @{ accessToken = @(@{ name = 'email' }); idToken = @(@{ name = 'email' }) }
    info           = @{
      privacyStatementUrl = 'https://report.ddabnik.net/poveritelnost.html'
      termsOfServiceUrl   = 'https://report.ddabnik.net/pravila.html'
      marketingUrl        = 'https://report.ddabnik.net/'
    }
  }
  Invoke-Graph PATCH "$G/applications/$($login.id)" @{ identifierUris = @("api://$($login.appId)") } | Out-Null
  $sp = (Invoke-Graph GET "$G/servicePrincipals?`$filter=appId eq '$($login.appId)'").value | Select-Object -First 1
  if (-not $sp) { Invoke-Graph POST "$G/servicePrincipals" @{ appId = $login.appId } | Out-Null }
} else {
  Write-Host "App '$loginName' exists."
}

# --- 3. Save settings ---------------------------------------------------------------------------
$apiSettings = "$PSScriptRoot\..\api\local.settings.json"
$s = Read-Utf8 $apiSettings | ConvertFrom-Json
foreach ($kv in @{ GRAPH_CLIENT_ID = $graphApp.appId; GRAPH_CERT_THUMBPRINT = $cert.Thumbprint; MS_CLIENT_ID = $login.appId }.GetEnumerator()) {
  $s.Values | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force
}
Write-Utf8 $apiSettings ($s | ConvertTo-Json -Depth 5)

$envPath = "$PSScriptRoot\..\web\.env.local"
$lines = @()
if (Test-Path $envPath) { $lines = @((Read-Utf8 $envPath) -split "`r?`n" | Where-Object { $_ -and $_ -notmatch '^VITE_MS_CLIENT_ID=' }) }
$lines += "VITE_MS_CLIENT_ID=$($login.appId)"
Write-Utf8 $envPath (($lines -join "`n") + "`n")

Write-Host ''
Write-Host '=== Done ===' -ForegroundColor Green
Write-Host "GRAPH_CLIENT_ID        $($graphApp.appId)"
Write-Host "GRAPH_CERT_THUMBPRINT  $($cert.Thumbprint)"
Write-Host "MS_CLIENT_ID           $($login.appId)   (GitHub variable MS_CLIENT_ID)"
