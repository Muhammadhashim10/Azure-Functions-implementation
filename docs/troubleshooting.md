# Troubleshooting Notes

This guide records the issues encountered while developing and operating the project. It distinguishes confirmed root causes from checks that only ruled out likely causes.

## Node.js version and Sharp compatibility

**Symptom:** A local/hosted function can fail to start or Sharp can fail to load when the runtime or native module architecture is incompatible.

**Investigation and response:** Node.js 22 and Azure Functions Core Tools v4 were used for local validation. Sharp includes native components, so use a supported Node version and build dependencies for the target OS/architecture. Do not copy Windows `node_modules` into a Linux Function App; deploy with the documented remote Linux build.

**Lesson:** Keep the local Node version, Function App runtime, and dependency build target aligned. Verify runtime support before changing major versions.

## Local port 7071 already in use

**Symptom:** Core Tools could not bind to its default local port.

**Resolution:** The host was run on port 7072. The local `COMPRESSION_FUNCTION_URL` must use the same port and the `/api/ImageCompress` route. Restore the normal value after testing if the local host returns to port 7071.

## Azure deployment authorization warnings

**Symptom:** Deployment produced an authorization warning.

**Available evidence:** The retained project notes do not include the full warning text, so its specific cause cannot be confirmed.

**Checks:** Verify `az account show`, the selected subscription, the target Function App/resource group, and the deploying identity's deployment permissions. Resolve the specific authorization error before treating deployment as successful; do not bypass authorization checks.

## HTTP 502 from the upload flow

**Symptom:** `ImageUpload` returned HTTP 502 with `executionStatus: compression_failed` even though the originals had been saved.

**Investigation:** The 502 is returned by `ImageUpload` when its downstream call fails or does not return `executionStatus: completed`. The HTTP request uses `POST`, JSON containing `{ "filename": "..." }`, and the `x-functions-key` header. Azure endpoint routing, key authentication, and access restrictions were inspected. Those checks alone did not identify the original failure.

**Diagnostic improvement:** `ImageUpload` now logs only Boolean configuration availability and records an invocation error message/cause, HTTP status, and a sanitized response body capped at 2,000 characters. `ImageCompress` logs sanitized error details for storage and image-processing failures. Never log the key, connection strings, or full secret-bearing URLs.

## Independently testing `ImageCompress`

**Symptom:** It can be unclear whether a failure is in compression or the upload-to-compression call.

**Check:** Call `POST /api/ImageCompress` with a function key and JSON filename for an original that already exists in source storage. A successful response is `200` with `executionStatus: completed`. This isolates the compression function; it does not verify the upload caller's environment configuration.

## Function-to-function communication checks

The investigation checked:

- `COMPRESSION_FUNCTION_URL` must identify the full `/api/ImageCompress` endpoint.
- `ImageUpload` sends a JSON filename body and the `x-functions-key` header.
- The configured key must belong to `ImageCompress`.
- App access restrictions must permit the request; no VNet integration or private endpoint was found in the inspected configuration.

The deployed compression endpoint accepted an authenticated request and returned its expected validation response to an invalid body. After correcting the configuration names below, a full cloud upload-to-compression request succeeded.

## Missing runtime configuration and confirmed root cause

**Symptom:** Log Stream reported:

```text
Compression function configuration is missing.
```

**Code path:** `ImageUpload` reads `process.env.COMPRESSION_FUNCTION_URL` and `process.env.COMPRESSION_FUNCTION_KEY`, then rejects the call if either value is falsy.

**Root cause:** The Azure App Settings were non-empty but named `Compression_Function_URL` and `Compression_Function_key`. The Function App runs Linux, where environment variable names are case-sensitive; those names did not populate the uppercase variables read by the code.

**Resolution:** The two existing settings were renamed to the exact uppercase names and the Function App restarted. No values were printed. Azure CLI verified the correct names were present and non-empty, and the old mixed-case names were absent. A subsequent deployed upload-to-compression request returned HTTP 200 with `executionStatus: completed`.

The codebase also has Boolean-only presence diagnostics. If the deployed package does not include that code revision, the log line will appear only after an approved code deployment.

## Security and verification lessons

- On Linux, match App Setting names exactly; visual similarity is not enough.
- Confirm settings by checking names and non-empty state without printing values.
- A successful independent function invocation does not prove that the caller has the required environment variables.
- Use unique filenames for test uploads. These functions do not delete uploaded blobs.
- Do not rotate keys, rewrite Git history, or publish code without the owner's approval.
