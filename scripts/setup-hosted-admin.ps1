# Creates the first Orbit administrator for the configured hosted service.
# Compatible with Windows PowerShell 5.1. Secret values are read only into memory.

$ErrorActionPreference = "Stop"
$serviceUrl = "https://orbit-i7s8.onrender.com"
$endpoint = "$serviceUrl/api/bootstrap/admin"

function ConvertFrom-SecureStringToPlainText([Security.SecureString] $SecureValue) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Get-ServerErrorMessage($Exception) {
    $response = $Exception.Response
    if ($null -eq $response) {
        return $Exception.Message
    }

    $statusCode = [int]$response.StatusCode
    $message = ""
    try {
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
        try { $body = $reader.ReadToEnd() } finally { $reader.Dispose() }
        if ($body) {
            try { $message = ($body | ConvertFrom-Json).error } catch { $message = $body }
        }
    }
    catch { }
    if (-not $message) { $message = $response.StatusDescription }
    return "Server returned HTTP ${statusCode}: $message"
}

$name = Read-Host "Administrator name"
$email = Read-Host "Administrator email"
$tokenSecure = Read-Host "INITIAL_ADMIN_TOKEN" -AsSecureString
$passwordSecure = Read-Host "Administrator password (10-256 characters)" -AsSecureString

$token = $null
$password = $null
try {
    if ([string]::IsNullOrWhiteSpace($name) -or [string]::IsNullOrWhiteSpace($email)) {
        throw "Name and email are required."
    }

    $token = ConvertFrom-SecureStringToPlainText $tokenSecure
    $password = ConvertFrom-SecureStringToPlainText $passwordSecure
    if ($token.Length -lt 32) { throw "The setup token must be at least 32 characters." }
    if ($password.Length -lt 10 -or $password.Length -gt 256) {
        throw "The administrator password must be between 10 and 256 characters."
    }

    $headers = @{ "X-Orbit-Bootstrap-Token" = $token }
    $body = @{ name = $name.Trim(); email = $email.Trim(); password = $password } | ConvertTo-Json -Compress
    $result = Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -ContentType "application/json" -Body $body

    if ($result.ok -eq $true) {
        Write-Host "Success: the first administrator was created. Remove INITIAL_ADMIN_TOKEN from Render now, then redeploy or restart the service." -ForegroundColor Green
    }
    else {
        Write-Host "The server did not confirm administrator creation." -ForegroundColor Yellow
    }
}
catch {
    Write-Host (Get-ServerErrorMessage $_.Exception) -ForegroundColor Red
    exit 1
}
finally {
    $token = $null
    $password = $null
    if ($null -ne $tokenSecure) { $tokenSecure.Dispose() }
    if ($null -ne $passwordSecure) { $passwordSecure.Dispose() }
}
