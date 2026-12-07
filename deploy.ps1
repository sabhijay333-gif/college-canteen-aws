<#
.SYNOPSIS
    Deploys the College Canteen Serverless stack to AWS (ap-south-1) using AWS SAM CLI,
    seeds DynamoDB MenuItems, updates frontend/config.js, and syncs frontend/ to S3.
#>
param(
    [string]$StackName = "college-canteen-stack",
    [string]$Region = "ap-south-1",
    [string]$StaffEmail = "",
    [string]$StudentEmail = ""
)

$ErrorActionPreference = "Stop"

Write-Host "1. Building SAM application..." -ForegroundColor Cyan
sam build --template-file template.yaml

Write-Host "2. Deploying CloudFormation stack '$StackName' to $Region..." -ForegroundColor Cyan
$paramOverrides = @()
if ($StaffEmail)   { $paramOverrides += "StaffAlertEmail=$StaffEmail" }
if ($StudentEmail) { $paramOverrides += "StudentAlertEmail=$StudentEmail" }

if ($paramOverrides.Count -gt 0) {
    sam deploy --stack-name $StackName --region $Region --capabilities CAPABILITY_IAM --resolve-s3 --no-confirm-changeset --parameter-overrides $paramOverrides
} else {
    sam deploy --stack-name $StackName --region $Region --capabilities CAPABILITY_IAM --resolve-s3 --no-confirm-changeset
}

Write-Host "3. Fetching stack outputs..." -ForegroundColor Cyan
$outputsJson = aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs" --output json
$outputs = $outputsJson | ConvertFrom-Json

$outMap = @{}
foreach ($o in $outputs) { $outMap[$o.OutputKey] = $o.OutputValue }

$apiUrl      = $outMap["ApiEndpoint"]
$poolId      = $outMap["CognitoUserPoolId"]
$clientId    = $outMap["CognitoClientId"]
$webBucket   = $outMap["WebsiteBucketName"]
$websiteUrl  = $outMap["WebsiteUrl"]

Write-Host "4. Writing frontend/config.js with live AWS outputs..." -ForegroundColor Cyan
$configContent = @"
window.CANTEEN_CONFIG = {
  MODE: "AWS",
  REGION: "$Region",
  API_BASE_URL: "$apiUrl",
  COGNITO_USER_POOL_ID: "$poolId",
  COGNITO_CLIENT_ID: "$clientId",
  POLL_INTERVAL_MS: 5000
};
"@
Set-Content -Path (Join-Path $PSScriptRoot "frontend\config.js") -Value $configContent -Encoding UTF8

Write-Host "5. Seeding MenuItems table in DynamoDB..." -ForegroundColor Cyan
$env:AWS_REGION = $Region
python (Join-Path $PSScriptRoot "backend\seed_data.py")

Write-Host "6. Uploading frontend/ to S3 bucket '$webBucket'..." -ForegroundColor Cyan
aws s3 sync (Join-Path $PSScriptRoot "frontend") "s3://$webBucket" --region $Region --delete

Write-Host "`nDeployment complete!" -ForegroundColor Green
Write-Host "Website URL : $websiteUrl"
Write-Host "API Endpoint: $apiUrl"
Write-Host "User Pool ID: $poolId"
Write-Host "Client ID   : $clientId"
Write-Host "`nReminder: Confirm SNS email subscription links in your inbox, and add Staff/Admin users to Cognito groups!" -ForegroundColor Yellow
