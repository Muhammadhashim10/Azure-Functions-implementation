# Deployment and Operations

This guide describes deploying the existing Functions project to existing Azure resources. It does not create infrastructure. Do not copy real credentials into this document, the shell history, screenshots, or source control.

## Prerequisites

- An existing Linux Azure Function App configured for Azure Functions v4 and Node.js 22.
- Azure Functions Core Tools v4 and Node.js 22 installed locally.
- Existing source and destination Storage accounts.
- An identity with permission to deploy code to the Function App and manage/create the required blob containers.
- A function key for `ImageCompress`.
- Azurite or a valid host storage setting for local execution.

Check the active Azure CLI account and subscription before running deployment commands:

```powershell
az login
az account show --query "{subscription:name, user:user.name}" --output table
az account set --subscription "<subscription-name-or-id>"
```

The Azure CLI output above is for operator verification. Do not paste access tokens or secret values into a terminal transcript.

## Storage account and container setup

The application expects these containers:

| Account | Container | Use |
|---|---|---|
| Source account | `original-images` | Source image read by `ImageCompress` |
| Destination account | `original-images` | Second copy of each original |
| Destination account | `compressed-images` | Compressed JPEG output |

Use the existing storage accounts. If a required container is missing, an authorized operator can create it with Azure CLI and Entra ID authentication:

```powershell
$sourceAccount = "<source-storage-account-name>"
$destinationAccount = "<destination-storage-account-name>"

az storage container create --account-name $sourceAccount --name original-images --auth-mode login
az storage container create --account-name $destinationAccount --name original-images --auth-mode login
az storage container create --account-name $destinationAccount --name compressed-images --auth-mode login
```

The signed-in identity needs appropriate Blob data-plane permissions. These commands create containers only if absent; they do not create storage accounts. Do not use real connection strings directly in command examples or documentation.

The Functions host also needs `AzureWebJobsStorage`. Configure it using an existing account and the deployment's approved secret-management process.

## Function App settings

Configure these settings in the existing Function App's **Configuration / Environment variables** page. Names are case-sensitive on Linux; use the exact spelling below.

| Setting | Value |
|---|---|
| `FUNCTIONS_WORKER_RUNTIME` | `node` |
| `AzureWebJobsStorage` | Host storage configuration |
| `SOURCE_STORAGE_CONNECTION` | Source account connection string |
| `DESTINATION_STORAGE_CONNECTION` | Destination account connection string |
| `COMPRESSION_FUNCTION_URL` | Full HTTPS endpoint ending in `/api/ImageCompress` |
| `COMPRESSION_FUNCTION_KEY` | Function key belonging to `ImageCompress` |

`COMPRESSION_FUNCTION_KEY` is used by `ImageUpload` for its internal call; it is not the key callers use for `ImageUpload`. Set values through the approved secure configuration workflow. Do not include production values in `local.settings.json.example`, deployment scripts, or screenshots. After changing app settings, allow the Function App to restart and confirm its state is Running.

For local development, create a private settings file from the template:

```powershell
Copy-Item .\local.settings.example.json .\local.settings.json
```

Replace the storage placeholders and local function-key placeholder in `local.settings.json`. `AzureWebJobsStorage` is set to `UseDevelopmentStorage=true` in the template and requires Azurite. The real `local.settings.json` is ignored by Git and Functions publishing.

## Local execution

From the project root:

```powershell
npm ci
func start
```

The default endpoints are:

- `http://localhost:7071/api/ImageUpload`
- `http://localhost:7071/api/ImageCompress`

If port 7071 is occupied, run `func start --port 7072` and change the local `COMPRESSION_FUNCTION_URL` to `http://localhost:7072/api/ImageCompress`. Both HTTP functions should appear in the Core Tools startup output.

## Manual deployment with Azure Functions Core Tools

Use a Node 22 toolchain. This project excludes `node_modules` from the publish package; use a remote Linux build so dependencies, including Sharp's native components, are installed for the target platform.

```powershell
$functionAppName = "<existing-function-app-name>"
func azure functionapp publish $functionAppName --build remote
```

Do **not** add `--publish-local-settings` for this project: it can publish local settings and overwrite Azure App Settings. Review Azure CLI account/subscription and deployment permissions before publishing. The repository owner should approve each production code deployment.

## PowerShell upload and verification

The following command captures the ImageUpload function key into a variable instead of printing it. Run it from a trusted PowerShell session with permission to read function keys. Use an image you control; the example filename is unique so it does not overwrite an existing blob.

```powershell
$resourceGroup = "<resource-group-name>"
$functionAppName = "<existing-function-app-name>"
$imagePath = (Resolve-Path ".\path\to\your-image.jpg").Path
$functionHost = az functionapp list `
  --query "[?name=='$functionAppName'].defaultHostName | [0]" `
  --output tsv
$uploadKey = az functionapp function keys list `
  --name $functionAppName `
  --resource-group $resourceGroup `
  --function-name ImageUpload `
  --query default `
  --output tsv

if (-not $functionHost -or -not $uploadKey) {
  throw "Could not resolve the Function App host or ImageUpload key."
}

$filename = "portfolio-test-$([guid]::NewGuid().ToString('N')).jpg"
$headers = @{ "x-functions-key" = $uploadKey }
$response = Invoke-WebRequest `
  -Uri "https://$functionHost/api/ImageUpload?filename=$filename" `
  -Method Post `
  -Headers $headers `
  -ContentType "image/jpeg" `
  -InFile $imagePath
$result = $response.Content | ConvertFrom-Json
$result | Select-Object originalFilename, originalSizeBytes, compressedSizeBytes, compressionPercentage, compressedFilename, executionStatus

Remove-Variable uploadKey, headers
```

Confirm HTTP `200` and `executionStatus` equal to `completed`; the result includes byte sizes and the measured percentage. The function writes three blobs (two originals and one compressed output) and does not automatically delete them. Use a unique filename and follow your storage-retention policy.

To invoke `ImageCompress` independently, the named original must already exist in the source account:

```powershell
$compressKey = az functionapp function keys list `
  --name $functionAppName `
  --resource-group $resourceGroup `
  --function-name ImageCompress `
  --query default `
  --output tsv
$body = @{ filename = "<existing-source-blob-name>" } | ConvertTo-Json -Compress
$headers = @{ "x-functions-key" = $compressKey }

Invoke-RestMethod `
  -Uri "https://$functionHost/api/ImageCompress" `
  -Method Post `
  -Headers $headers `
  -ContentType "application/json" `
  -Body $body

Remove-Variable compressKey, headers
```

## Post-deployment verification

1. Confirm both `ImageUpload` and `ImageCompress` are listed in the Function App.
2. Verify app-setting names and non-empty values without echoing values.
3. Use a unique, authorized test image and the PowerShell request above.
4. Confirm the response is HTTP 200 / `completed`.
5. Confirm the two originals and the compressed JPEG appear in their respective containers.
6. Review Log Stream for function execution and ensure logs contain no keys or connection strings.

Do not capture or share function keys, connection strings, access tokens, or unredacted App Settings.
