<#
.SYNOPSIS
    Deploys the entire College Canteen Serverless stack using ONLY AWS CLI v2
    (no SAM CLI or local Python required), seeds MenuItems, configures
    frontend/config.js, uploads frontend/ to S3, and optionally sets a $1 AWS Budget alert.
#>
param(
    [string]$StackName = "college-canteen-stack",
    [string]$Region = "ap-south-1",
    [string]$ProfileName = "",
    [string]$StaffEmail = "",
    [string]$StudentEmail = "",
    [string]$BudgetEmail = ""
)

$ErrorActionPreference = "Stop"

if ($ProfileName) {
    $env:AWS_PROFILE = $ProfileName
}

# Resolve aws.exe even if PATH has not refreshed in the current shell
$awsCmd = Get-Command aws -ErrorAction SilentlyContinue
$awsExe = if ($awsCmd) { $awsCmd.Source } else { "C:\Program Files\Amazon\AWSCLIV2\aws.exe" }
if (-not (Test-Path $awsExe)) {
    throw "AWS CLI v2 not found. Install Amazon.AWSCLI and run 'aws configure' first."
}

Write-Host "1. Verifying AWS credentials..." -ForegroundColor Cyan
$identity = (& $awsExe sts get-caller-identity --output json | ConvertFrom-Json)
$accountId = $identity.Account
Write-Host "   Account: $accountId | ARN: $($identity.Arn)" -ForegroundColor Green

if ($BudgetEmail) {
    Write-Host "2. Creating `$1 monthly AWS Budgets alert..." -ForegroundColor Cyan
    $budgetJson = @{
        BudgetName = "CollegeCanteenMiniProject-1USD"
        BudgetLimit = @{ Amount = "1"; Unit = "USD" }
        TimeUnit = "MONTHLY"
        BudgetType = "COST"
    } | ConvertTo-Json -Compress -Depth 4
    $notifJson = @(
        @{
            Notification = @{
                NotificationType = "ACTUAL"
                ComparisonOperator = "GREATER_THAN"
                Threshold = 80
                ThresholdType = "PERCENTAGE"
            }
            Subscribers = @(
                @{ SubscriptionType = "EMAIL"; Address = $BudgetEmail }
            )
        }
    ) | ConvertTo-Json -Compress -Depth 5

    try {
        & $awsExe budgets create-budget --account-id $accountId --budget $budgetJson --notifications-with-subscribers $notifJson 2>$null
        Write-Host "   Budget alert created for $BudgetEmail." -ForegroundColor Green
    } catch {
        Write-Host "   Skipping budget creation (may already exist or lack budgets permission)." -ForegroundColor Yellow
    }
}

$artifactBucket = "canteen-deploy-$accountId-$Region"
Write-Host "3. Ensuring deployment artifacts bucket '$artifactBucket'..." -ForegroundColor Cyan
$prevErr = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& $awsExe s3api head-bucket --bucket $artifactBucket 2>$null
$bucketExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErr
if (-not $bucketExists) {
    if ($Region -eq "us-east-1") {
        & $awsExe s3api create-bucket --bucket $artifactBucket --region $Region | Out-Null
    } else {
        & $awsExe s3api create-bucket --bucket $artifactBucket --region $Region --create-bucket-configuration LocationConstraint=$Region | Out-Null
    }
    if ($LASTEXITCODE -ne 0) { throw "Failed to create artifact bucket '$artifactBucket'." }
}

$templatePath = Join-Path $PSScriptRoot "template.yaml"
$packagedPath = Join-Path $PSScriptRoot "packaged.yaml"

Write-Host "4. Packaging Lambda code and CloudFormation template..." -ForegroundColor Cyan
& $awsExe cloudformation package `
    --template-file $templatePath `
    --s3-bucket $artifactBucket `
    --output-template-file $packagedPath `
    --region $Region | Out-Null
if ($LASTEXITCODE -ne 0) { throw "cloudformation package failed." }

Write-Host "5. Deploying CloudFormation stack '$StackName' to $Region..." -ForegroundColor Cyan
$paramArgs = @()
if ($StaffEmail)   { $paramArgs += "StaffAlertEmail=$StaffEmail" }
if ($StudentEmail) { $paramArgs += "StudentAlertEmail=$StudentEmail" }

$deployArgs = @(
    "cloudformation", "deploy",
    "--template-file", $packagedPath,
    "--stack-name", $StackName,
    "--region", $Region,
    "--capabilities", "CAPABILITY_IAM", "CAPABILITY_AUTO_EXPAND",
    "--no-fail-on-empty-changeset"
)
if ($paramArgs.Count -gt 0) {
    $deployArgs += "--parameter-overrides"
    $deployArgs += $paramArgs
}
& $awsExe @deployArgs
if ($LASTEXITCODE -ne 0) { throw "cloudformation deploy failed." }

if (Test-Path $packagedPath) { Remove-Item $packagedPath -Force }

Write-Host "6. Fetching stack outputs..." -ForegroundColor Cyan
$outputs = (& $awsExe cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs" --output json | ConvertFrom-Json)
$outMap = @{}
foreach ($o in $outputs) { $outMap[$o.OutputKey] = $o.OutputValue }

$apiUrl     = $outMap["ApiEndpoint"]
$poolId     = $outMap["CognitoUserPoolId"]
$clientId   = $outMap["CognitoClientId"]
$webBucket  = $outMap["WebsiteBucketName"]
$websiteUrl = $outMap["WebsiteUrl"]

Write-Host "7. Updating frontend/config.js with live AWS outputs..." -ForegroundColor Cyan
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
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot "frontend\config.js"), $configContent, [System.Text.UTF8Encoding]::new($false))

Write-Host "8. Seeding MenuItems table in DynamoDB..." -ForegroundColor Cyan
$sampleItems = Get-Content (Join-Path $PSScriptRoot "backend\sample-menu.json") -Raw | ConvertFrom-Json
$nowIso = (Get-Date).ToUniversalTime().ToString("o")
$putRequests = @()
foreach ($it in $sampleItems) {
    $putRequests += @{
        PutRequest = @{
            Item = @{
                itemId      = @{ S = [string]$it.itemId }
                name        = @{ S = [string]$it.name }
                category    = @{ S = [string]$it.category }
                price       = @{ N = [string]$it.price }
                isAvailable = @{ BOOL = [bool]$it.isAvailable }
                imageUrl    = @{ S = [string]($it.imageUrl) }
                updatedAt   = @{ S = $nowIso }
            }
        }
    }
}
$batchFile = Join-Path $PSScriptRoot "seed-batch.tmp.json"
$batchJson = @{ MenuItems = $putRequests } | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText($batchFile, $batchJson, [System.Text.UTF8Encoding]::new($false))
try {
    & $awsExe dynamodb batch-write-item --request-items "file://$batchFile" --region $Region | Out-Null
} finally {
    if (Test-Path $batchFile) { Remove-Item $batchFile -Force }
}

Write-Host "9. Uploading frontend/ to S3 bucket '$webBucket'..." -ForegroundColor Cyan
& $awsExe s3 sync (Join-Path $PSScriptRoot "frontend") "s3://$webBucket" --region $Region --delete

Write-Host "`nAWS Integration Complete!" -ForegroundColor Green
Write-Host "Website URL : $websiteUrl"
Write-Host "API Endpoint: $apiUrl"
Write-Host "User Pool ID: $poolId"
Write-Host "Client ID   : $clientId"
