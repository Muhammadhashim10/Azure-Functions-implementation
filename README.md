# Azure Serverless Image Processing

[![Azure Functions](https://img.shields.io/badge/Azure-Functions-0078D4?logo=microsoftazure&logoColor=white)](https://azure.microsoft.com/products/functions/)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![JavaScript](https://img.shields.io/badge/JavaScript-ES2022-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/docs/Web/JavaScript)
[![Azure Blob Storage](https://img.shields.io/badge/Azure-Blob%20Storage-0078D4?logo=microsoftazure&logoColor=white)](https://azure.microsoft.com/products/storage/blobs/)
[![Sharp](https://img.shields.io/badge/Image%20processing-Sharp-99CC00)](https://sharp.pixelplumbing.com/)

A serverless image-processing project built with **Azure Functions**, **Azure Blob Storage**, **Node.js 22**, and **Sharp**. An HTTP upload stores the original image in two existing storage accounts and invokes a second authenticated HTTP-triggered function to create a compressed JPEG.

> **Portfolio project:** the Azure resources already exist in the author's environment. This repository documents the application and deployment procedure; it does not provision infrastructure.

## Overview

The application separates upload/orchestration from image processing:

1. `ImageUpload` accepts a binary image over HTTP.
2. The original is written to the `original-images` container in both the source and destination storage accounts.
3. `ImageUpload` calls `ImageCompress` over authenticated HTTP using a function key.
4. `ImageCompress` reads the original from source storage, rotates/resizes/flattens it with Sharp, encodes JPEG, then writes it to destination storage.
5. The upload endpoint returns file sizes and the measured compression percentage.

## Project objectives

- Demonstrate HTTP-triggered Azure Functions using Node.js.
- Show function-to-function HTTP orchestration with function-key authentication.
- Process binary uploads while retaining the original in both configured accounts.
- Use Blob Storage for source and compressed assets.
- Return measurable compression results to the caller.

## Key features

- Two HTTP `POST` functions with function-level authentication.
- Original-image copies in both configured storage accounts.
- Sharp image processing: EXIF orientation, maximum width of 1280 pixels without enlargement, white background flattening, and JPEG quality 70 with MozJPEG.
- Separate source and destination storage accounts and containers.
- JSON status responses, bounded/redacted invocation diagnostics, and Boolean-only configuration-presence logs.
- Configuration through environment variables; local secrets are kept in the ignored `local.settings.json`.

## Technology stack

| Area | Technology |
|---|---|
| Serverless runtime | Azure Functions v4 |
| Language/runtime | JavaScript, Node.js 22 |
| HTTP | Azure Functions HTTP triggers, `fetch` |
| Object storage | Azure Blob Storage, `@azure/storage-blob` |
| Image processing | Sharp |
| Local development | Azure Functions Core Tools v4 |

## Azure resources and storage layout

The application uses one Function App and two application storage accounts. The Functions host also requires `AzureWebJobsStorage`; it may be an existing account configured for the Function App.

| Resource | Container | Purpose |
|---|---|---|
| Function App | — | Hosts `ImageUpload` and `ImageCompress` |
| Source storage account | `original-images` | Stores the source image read by `ImageCompress` |
| Destination storage account | `original-images` | Keeps a second copy of the original |
| Destination storage account | `compressed-images` | Stores the compressed `.jpg` output |

The Function App settings use **exact, case-sensitive names**. This matters on the Linux Function App: `COMPRESSION_FUNCTION_URL` is not the same environment variable as `Compression_Function_URL`.

## Architecture

![Azure serverless image-processing architecture](architecture/architecture.svg)

### Workflow

1. A client sends an image as the raw body of an HTTP `POST` to `ImageUpload`.
2. `ImageUpload` validates the filename and image content type.
3. The function writes the original bytes to `source/original-images` and `destination/original-images`.
4. It makes an authenticated JSON `POST` to `ImageCompress`, sending the filename in the body and the function key in the `x-functions-key` header.
5. `ImageCompress` downloads that filename from `source/original-images`.
6. Sharp applies orientation, resize, flattening, and JPEG encoding.
7. The compressed file is uploaded to `destination/compressed-images`.
8. `ImageUpload` returns the original/compressed sizes, output filename, and compression percentage.

The compression function can also be called independently, provided the named source blob already exists.

### Mermaid diagram

```mermaid
flowchart LR
    U[Client] -->|HTTP POST image bytes| IU[ImageUpload<br/>HTTP trigger]
    IU -->|Original image| SO[(Source account<br/>original-images)]
    IU -->|Original image copy| DO[(Destination account<br/>original-images)]
    IU -->|Authenticated HTTP POST<br/>JSON filename + x-functions-key| IC[ImageCompress<br/>HTTP trigger]
    SO -->|Download original| IC
    IC -->|Sharp: rotate, resize,<br/>flatten, encode JPEG| SH[Image processing]
    SH -->|Compressed JPEG| DC[(Destination account<br/>compressed-images)]
    IU -->|HTTP 200 + compression metrics| U
```

## API reference

Both functions require a function key. Send it in the `x-functions-key` header; do not put keys in URLs or request logs.

### Upload and automatically compress

| Property | Value |
|---|---|
| Method | `POST` |
| Route | `/api/ImageUpload?filename=<filename>` |
| Authentication | Function key |
| Content-Type | An `image/*` media type, such as `image/jpeg` |
| Body | Raw image bytes, not multipart form data |

Example success response:

```json
{
  "originalFilename": "photo.png",
  "originalSizeBytes": 6585262,
  "compressedSizeBytes": 128948,
  "compressionPercentage": 98.04,
  "compressedFilename": "photo.jpg",
  "executionStatus": "completed"
}
```

Relevant outcomes: `200 completed`, `400 invalid_request`, `500 upload_failed`, and `502 compression_failed`. The 502 indicates the originals were saved but compression did not complete.

### Run compression independently

| Property | Value |
|---|---|
| Method | `POST` |
| Route | `/api/ImageCompress` |
| Authentication | Function key |
| Content-Type | `application/json` |
| Body | `{"filename":"photo.png"}` |

The named source blob must exist in the source account's `original-images` container. The function returns `200 completed` on success; validation, download, processing, and save failures have distinct status codes and `executionStatus` values.

## Configuration

Copy [`local.settings.example.json`](local.settings.example.json) to `local.settings.json` for local work, then replace placeholders locally. Do not commit the real file or paste secrets into issues, screenshots, or logs.

| Setting | Purpose |
|---|---|
| `AzureWebJobsStorage` | Storage used by the Functions host. The template uses Azurite's development connection string. |
| `FUNCTIONS_WORKER_RUNTIME` | Set to `node`. |
| `SOURCE_STORAGE_CONNECTION` | Connection string for the source Blob Storage account. |
| `DESTINATION_STORAGE_CONNECTION` | Connection string for the destination Blob Storage account. |
| `COMPRESSION_FUNCTION_URL` | Full compression endpoint, e.g. `https://<function-host>/api/ImageCompress`. |
| `COMPRESSION_FUNCTION_KEY` | Function key for `ImageCompress`, sent as `x-functions-key`. |

Configure Azure App Settings with the **exact uppercase names** above. Use the Function App configuration surface and a secure secret-management process; do not publish local settings during deployment.

## Local setup

Prerequisites: Node.js 22, npm, Azure Functions Core Tools v4, and Azurite or a suitable host-storage setting. The two Blob Storage connection strings must point to storage accounts and containers you are authorized to use.

```powershell
Copy-Item local.settings.example.json local.settings.json
# Edit local.settings.json locally; do not commit it.
npm ci
npm start
```

The default local endpoints are:

- `http://localhost:7071/api/ImageUpload`
- `http://localhost:7071/api/ImageCompress`

If port 7071 is occupied, start the host on another port (for example `func start --port 7072`) and update `COMPRESSION_FUNCTION_URL` to use that port.

## Testing

The repository currently has no automated test suite: `npm test` prints `No tests yet...`. Validate syntax and use a test image with a unique filename when exercising the live flow. The application stores blobs; it does not automatically remove test uploads.

```powershell
node --check src\functions\ImageUpload.js
node --check src\functions\ImageCompress.js
npm test
```

For PowerShell examples that call the deployed endpoint and inspect the response, see [Deployment guide](docs/deployment.md).

## Performance result

A successful integration run recorded:

| Original | Compressed | Reduction |
|---:|---:|---:|
| 6,585,262 bytes | 128,948 bytes | 98.04% |

Results depend on the input image. The percentage is calculated from byte lengths and is not guaranteed for every image.

## Production troubleshooting experience

A production upload returned HTTP 502 with `compression_failed`. Azure App Settings contained non-empty values, but the names were `Compression_Function_URL` and `Compression_Function_key`; the Linux Node.js code read `COMPRESSION_FUNCTION_URL` and `COMPRESSION_FUNCTION_KEY`. Environment-variable names are case-sensitive on Linux. Correcting the names resolved the issue, and a subsequent Azure end-to-end request returned HTTP 200 with `completed`.

The caller now logs only Boolean setting availability, and invocation errors include sanitized status/body details. See [Troubleshooting](docs/troubleshooting.md) for the investigation and lessons learned.

## Security considerations

- `local.settings.json`, `.env` files, test images, and operational notes are excluded from Git; `local.settings.json` is also excluded from Functions publishing.
- Example settings contain placeholders only.
- Azure Function keys are passed in headers and must be kept secret.
- Error logging redacts known credentials and limits logged response-body length; never add secrets to log messages.
- This project currently uses storage connection strings. Prefer managed identity and least-privilege data roles as a future hardening step.
- The workspace does not currently have prior Git history, so historical commits could not be inspected for exposed secrets. Rotate any credentials that may previously have been committed or shared.

## Current limitations

- The upload request and compression call are synchronous and subject to HTTP/function timeout limits.
- No retries, queue-based background processing, automated tests, or CI/CD pipeline are configured.
- The project uses connection strings rather than managed identity.
- The compression output is JPEG; image-size limits and content validation beyond request metadata should be reviewed before accepting untrusted public traffic.
- The repository requires existing Azure resources and configuration; it does not provision them.

## Future improvements

- Add focused unit and integration tests.
- Move orchestration to a durable/asynchronous pattern if workloads outgrow synchronous HTTP.
- Adopt managed identity, least privilege, and centralized secret management.
- Add explicit upload size limits, monitoring/alerts, and idempotency controls.

## Screenshots

Screenshots are intentionally not fabricated. Capture the recommended, redacted views listed in [`screenshots/README.md`](screenshots/README.md), then add the image files and link them here.

## Repository structure

```text
azure-serverless-image-processing/
├── src/functions/
│   ├── ImageCompress.js
│   └── ImageUpload.js
├── architecture/
│   └── architecture.svg
├── docs/
│   ├── deployment.md
│   └── troubleshooting.md
├── screenshots/
│   └── README.md
├── .funcignore
├── .gitignore
├── host.json
├── local.settings.example.json
├── package.json
├── package-lock.json
└── README.md
```

## Skills demonstrated

Azure Functions, HTTP APIs, function-key authentication, Azure Blob Storage, Node.js, Sharp image processing, environment configuration, cloud troubleshooting, PowerShell testing, and secure documentation practices.

## Author

**Muhammad Hashim Hafeez**

Repository name: `azure-serverless-image-processing`
