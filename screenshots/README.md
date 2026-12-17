# Portfolio Screenshot Checklist

Capture genuine screenshots from the actual Azure portal, PowerShell session, and VS Code workspace. Do not fabricate UI, edit metrics, or include secrets. Crop or blur subscription IDs, tenant IDs, account names when private, function keys, connection strings, access tokens, and unrelated personal information.

Save approved images in this directory using these filenames:

| Filename | Capture |
|---|---|
| `function-app-overview.png` | Azure Function App overview showing runtime/state; hide subscription and tenant identifiers. |
| `deployed-functions.png` | Function App function list showing `ImageUpload` and `ImageCompress`. |
| `source-original-images.png` | Source account's `original-images` container with a safe test filename. |
| `destination-original-images.png` | Destination account's `original-images` container with the matching original. |
| `destination-compressed-images.png` | Destination account's `compressed-images` container with the JPEG output. |
| `powershell-http-200.png` | Successful PowerShell response with HTTP 200 and `executionStatus: completed`; ensure keys are not visible. |
| `compression-metrics.png` | JSON response showing original/compressed byte sizes and percentage. |
| `azure-log-stream-success.png` | Successful Function App Log Stream execution with no secrets or unredacted request headers. |
| `vscode-project-structure.png` | VS Code Explorer showing the project structure, without local settings or secret files. |
| `original-vs-compressed.png` | Side-by-side comparison using an image you are authorized to share. |

The main README intentionally has no image embeds yet, so it will not contain broken screenshot references. Once a screenshot exists and has been reviewed for sensitive data, add it with a relative Markdown link, for example:

```markdown
![Successful upload response](./powershell-http-200.png)
```
