<#
.SYNOPSIS
  Sets up citizen sign-up / sign-in in a Microsoft Entra External ID (external) tenant:
  registration with email + password, Google and Facebook.

    .\04-external-id.ps1 -Tenant ddabniksignali.onmicrosoft.com

  Run it once after creating the external tenant, and again after filling in
  ..\.secrets\social-login.json (Google / Facebook keys). Safe to re-run: every step is idempotent.

  Creates/updates:
    - app registration (SPA) with redirect URIs, the Signals.Write scope and admin consent
    - Google and Facebook identity providers (only those with keys in social-login.json)
    - user flow "sign up and sign in" (email + password, plus the social providers) linked to the app
  Writes CIAM_* into ..\api\local.settings.json and VITE_CIAM_* into ..\web\.env.local.
#>
param(
  [Parameter(Mandatory)] [string] $Tenant,
  [string] $SocialFile = "$PSScriptRoot\..\.secrets\social-login.json",
  [string[]] $RedirectUris = @('https://report.ddabnik.net/', 'http://localhost:5173/')
)
$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'

Import-Module Microsoft.Graph.Authentication
Connect-MgGraph -TenantId $Tenant -UseDeviceCode -NoWelcome -ContextScope Process -Scopes `
  'Application.ReadWrite.All', 'IdentityProvider.ReadWrite.All', 'EventListener.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All'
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
function Test-Key($v) { $v -and $v -notmatch '^\.\.\.|\.\.\.$|^1234567890$' }

$names = (Read-Utf8 "$PSScriptRoot\schema.json" | ConvertFrom-Json).externalId

# --- Tenant ------------------------------------------------------------------------------
$org = (Invoke-Graph GET "$G/organization?`$select=id,verifiedDomains").value[0]
$tenantId = $org.id
$initial = ($org.verifiedDomains | Where-Object { $_.isInitial }).name
$sub = $initial -replace '\.onmicrosoft\.com$', ''
Write-Host "External tenant $initial ($tenantId)"

# --- 1. App registration -----------------------------------------------------------------
$appName = $names.appDisplayName
$app = (Invoke-Graph GET "$G/applications?`$filter=displayName eq '$appName'").value | Select-Object -First 1
if (-not $app) {
  Write-Host "Creating app '$appName'..."
  $app = Invoke-Graph POST "$G/applications" @{
    displayName    = $appName
    signInAudience = 'AzureADMyOrg'
    spa            = @{ redirectUris = $RedirectUris }
    info           = @{ privacyStatementUrl = 'https://report.ddabnik.net/poveritelnost.html'; termsOfServiceUrl = 'https://report.ddabnik.net/pravila.html' }
    api            = @{
      requestedAccessTokenVersion = 2
      oauth2PermissionScopes      = @(@{
        id = [guid]::NewGuid().ToString(); value = 'Signals.Write'; type = 'User'; isEnabled = $true
        adminConsentDisplayName = $names.consentName; adminConsentDescription = $names.consentDescription
        userConsentDisplayName  = $names.consentName; userConsentDescription  = $names.consentDescription
      })
    }
    optionalClaims = @{ accessToken = @(@{ name = 'email'; essential = $false }) }
  }
} else {
  Invoke-Graph PATCH "$G/applications/$($app.id)" @{ spa = @{ redirectUris = $RedirectUris } } | Out-Null
  $app = Invoke-Graph GET "$G/applications/$($app.id)"
}
$scopeId = ($app.api.oauth2PermissionScopes | Where-Object { $_.value -eq 'Signals.Write' }).id

# Identifier URI + permissions: openid, offline_access (Graph) and our own Signals.Write.
$graphAppId = '00000003-0000-0000-c000-000000000000'
Invoke-Graph PATCH "$G/applications/$($app.id)" @{
  identifierUris         = @("api://$($app.appId)")
  requiredResourceAccess = @(
    @{ resourceAppId = $graphAppId; resourceAccess = @(
        @{ id = '37f7f235-527c-4136-accd-4a02d197296e'; type = 'Scope' },   # openid
        @{ id = '7427e0e9-2fba-42fe-b0c0-848c9e6a8182'; type = 'Scope' }) }, # offline_access
    @{ resourceAppId = $app.appId; resourceAccess = @(@{ id = $scopeId; type = 'Scope' }) }
  )
} | Out-Null

$sp = (Invoke-Graph GET "$G/servicePrincipals?`$filter=appId eq '$($app.appId)'").value | Select-Object -First 1
if (-not $sp) { $sp = Invoke-Graph POST "$G/servicePrincipals" @{ appId = $app.appId } }
$graphSp = (Invoke-Graph GET "$G/servicePrincipals?`$filter=appId eq '$graphAppId'").value[0]

# Admin consent, so citizens never see a consent screen.
foreach ($grant in @(@{ resourceId = $graphSp.id; scope = 'openid offline_access' }, @{ resourceId = $sp.id; scope = 'Signals.Write' })) {
  $existing = (Invoke-Graph GET "$G/oauth2PermissionGrants?`$filter=clientId eq '$($sp.id)' and resourceId eq '$($grant.resourceId)'").value | Select-Object -First 1
  if ($existing) { Invoke-Graph PATCH "$G/oauth2PermissionGrants/$($existing.id)" @{ scope = $grant.scope } | Out-Null }
  else { Invoke-Graph POST "$G/oauth2PermissionGrants" @{ clientId = $sp.id; consentType = 'AllPrincipals'; resourceId = $grant.resourceId; scope = $grant.scope } | Out-Null }
}
Write-Host "  app $($app.appId) ready (consent granted)"

# --- 2. Google / Facebook ----------------------------------------------------------------
$social = if (Test-Path $SocialFile) { Read-Utf8 $SocialFile | ConvertFrom-Json } else { $null }
$wanted = @()
$providers = @(
  @{ type = 'Google';   id = 'Google-OAUTH';   cid = $social.google.clientId; secret = $social.google.clientSecret },
  @{ type = 'Facebook'; id = 'Facebook-OAUTH'; cid = $social.facebook.appId;  secret = $social.facebook.appSecret }
)
$existingIdps = (Invoke-Graph GET "$G/identity/identityProviders").value
foreach ($p in $providers) {
  if (-not ((Test-Key $p.cid) -and (Test-Key $p.secret))) { Write-Host "  $($p.type): no keys in social-login.json, skipped" -ForegroundColor Yellow; continue }
  $idp = $existingIdps | Where-Object { $_.identityProviderType -eq $p.type } | Select-Object -First 1
  if ($idp) {
    Invoke-Graph PATCH "$G/identity/identityProviders/$($idp.id)" @{ '@odata.type' = '#microsoft.graph.socialIdentityProvider'; clientId = $p.cid; clientSecret = $p.secret } | Out-Null
  } else {
    $idp = Invoke-Graph POST "$G/identity/identityProviders" @{ '@odata.type' = '#microsoft.graph.socialIdentityProvider'; displayName = $p.type; identityProviderType = $p.type; clientId = $p.cid; clientSecret = $p.secret }
  }
  $wanted += $idp.id
  Write-Host "  $($p.type) provider ready ($($idp.id))"
}

# --- 3. User flow: sign up + sign in ----------------------------------------------------
$flowName = $names.userFlowName
$flow = (Invoke-Graph GET "$G/identity/authenticationEventsFlows").value | Where-Object { $_.displayName -eq $flowName } | Select-Object -First 1
if (-not $flow) {
  Write-Host "Creating user flow '$flowName'..."
  $flow = Invoke-Graph POST "$G/identity/authenticationEventsFlows" @{
    '@odata.type'                 = '#microsoft.graph.externalUsersSelfServiceSignUpEventsFlow'
    displayName                   = $flowName
    onInteractiveAuthFlowStart    = @{ '@odata.type' = '#microsoft.graph.onInteractiveAuthFlowStartExternalUsersSelfServiceSignUp'; isSignUpAllowed = $true }
    onAuthenticationMethodLoadStart = @{
      '@odata.type'     = '#microsoft.graph.onAuthenticationMethodLoadStartExternalUsersSelfServiceSignUp'
      identityProviders = @(@{ id = 'EmailPassword-OAUTH' }) + @($wanted | ForEach-Object { @{ id = $_ } })
    }
    onAttributeCollection         = @{
      '@odata.type' = '#microsoft.graph.onAttributeCollectionExternalUsersSelfServiceSignUp'
      attributes    = @(
        @{ id = 'email'; displayName = 'Email Address'; description = 'Email address of the user'; userFlowAttributeType = 'builtIn'; dataType = 'string' },
        @{ id = 'displayName'; displayName = 'Display Name'; description = 'Display Name of the User.'; userFlowAttributeType = 'builtIn'; dataType = 'string' })
      attributeCollectionPage = @{ views = @(@{ inputs = @(
        @{ attribute = 'email'; label = 'Email Address'; inputType = 'text'; hidden = $true; editable = $false; writeToDirectory = $true; required = $true; validationRegEx = '^[a-zA-Z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$'; options = @() },
        @{ attribute = 'displayName'; label = $names.displayNameLabel; inputType = 'text'; hidden = $false; editable = $true; writeToDirectory = $true; required = $true; validationRegEx = '^.{2,64}$'; options = @() }) }) }
    }
  }
} else {
  $base = "$G/identity/authenticationEventsFlows/$($flow.id)/microsoft.graph.externalUsersSelfServiceSignUpEventsFlow/onAuthenticationMethodLoadStart/microsoft.graph.onAuthenticationMethodLoadStartExternalUsersSelfServiceSignUp/identityProviders"
  $have = @((Invoke-Graph GET $base).value | ForEach-Object { $_.id })
  foreach ($id in $wanted) {
    if ($have -notcontains $id) { Invoke-Graph POST "$base/`$ref" @{ '@odata.id' = "$G/identity/identityProviders/$id" } | Out-Null; Write-Host "  added $id to the user flow" }
  }
}

$apps = "$G/identity/authenticationEventsFlows/$($flow.id)/conditions/applications/includeApplications"
if (-not ((Invoke-Graph GET $apps).value | Where-Object { $_.appId -eq $app.appId })) {
  Invoke-Graph POST $apps @{ '@odata.type' = '#microsoft.graph.authenticationConditionApplication'; appId = $app.appId } | Out-Null
}
Write-Host "  user flow linked to the app"

# --- 4. Local settings ---------------------------------------------------------------------
$apiSettings = "$PSScriptRoot\..\api\local.settings.json"
$s = Read-Utf8 $apiSettings | ConvertFrom-Json
foreach ($kv in @{ CIAM_TENANT_ID = $tenantId; CIAM_TENANT_SUBDOMAIN = $sub; CIAM_CLIENT_ID = $app.appId }.GetEnumerator()) {
  $s.Values | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force
}
Write-Utf8 $apiSettings ($s | ConvertTo-Json -Depth 5)

$envPath = "$PSScriptRoot\..\web\.env.local"
$lines = @()
if (Test-Path $envPath) { $lines = @((Read-Utf8 $envPath) -split "`r?`n" | Where-Object { $_ -and $_ -notmatch '^VITE_CIAM_(SUBDOMAIN|CLIENT_ID)=' }) }
$lines += "VITE_CIAM_SUBDOMAIN=$sub", "VITE_CIAM_CLIENT_ID=$($app.appId)"
Write-Utf8 $envPath (($lines -join "`n") + "`n")

Write-Host ''
Write-Host '=== Done ===' -ForegroundColor Green
Write-Host "CIAM_TENANT_ID         $tenantId"
Write-Host "CIAM_TENANT_SUBDOMAIN  $sub"
Write-Host "CIAM_CLIENT_ID         $($app.appId)"
Write-Host ''
Write-Host 'Google - Authorized redirect URIs:'
foreach ($u in "https://$tenantId.ciamlogin.com/$tenantId/federation/oidc/accounts.google.com", "https://$tenantId.ciamlogin.com/$initial/federation/oidc/accounts.google.com",
               "https://$sub.ciamlogin.com/$tenantId/federation/oauth2", "https://$sub.ciamlogin.com/$initial/federation/oauth2") { Write-Host "  $u" }
Write-Host 'Facebook - Valid OAuth Redirect URIs:'
foreach ($u in "https://$tenantId.ciamlogin.com/$tenantId/federation/oauth2", "https://$tenantId.ciamlogin.com/$initial/federation/oauth2",
               "https://$sub.ciamlogin.com/$tenantId/federation/oauth2", "https://$sub.ciamlogin.com/$initial/federation/oauth2") { Write-Host "  $u" }
