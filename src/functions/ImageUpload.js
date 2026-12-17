const { app } = require('@azure/functions');
const { BlobServiceClient } = require('@azure/storage-blob');

function sanitizeDiagnosticText(value, secrets) {
    let text = String(value ?? '');
    for (const secret of secrets) {
        if (secret) {
            text = text.split(secret).join('[REDACTED]');
        }
    }

    return text
        .replace(/([?&](?:code|sig|se|sp|sv|sr)=)[^&\s"'<>]+/gi, '$1[REDACTED]')
        .replace(/((?:x-functions-key|authorization|accountkey|sharedaccesssignature)\s*["']?\s*[:=]\s*["']?)[^"',}\r\n]+/gi, '$1[REDACTED]');
}

function getErrorDetails(error, secrets, depth = 0) {
    const details = {
        name: sanitizeDiagnosticText(error?.name || 'UnknownError', secrets),
        message: sanitizeDiagnosticText(error?.message || String(error), secrets)
    };

    if (error?.code) {
        details.code = sanitizeDiagnosticText(error.code, secrets);
    }
    if (error?.cause && depth < 3) {
        details.cause = getErrorDetails(error.cause, secrets, depth + 1);
    }

    return details;
}

app.http('ImageUpload', {
    methods: ['POST'],
    authLevel: 'function',

    handler: async (request, context) => {
        const fileName = request.query.get('filename');
        const contentType = request.headers.get('content-type');

        if (
            !fileName ||
            fileName.length > 255 ||
            fileName === '.' ||
            fileName === '..' ||
            /[\\/\u0000-\u001f]/.test(fileName) ||
            !contentType?.toLowerCase().startsWith('image/')
        ) {
            return {
                status: 400,
                jsonBody: {
                    executionStatus: 'invalid_request',
                    message: 'Provide a valid filename and an image content type.'
                }
            };
        }

        let image;
        try {
            image = Buffer.from(await request.arrayBuffer());
        } catch {
            return {
                status: 400,
                jsonBody: {
                    executionStatus: 'invalid_request',
                    message: 'The image request body could not be read.'
                }
            };
        }

        if (image.length === 0) {
            return {
                status: 400,
                jsonBody: {
                    executionStatus: 'invalid_request',
                    message: 'Image is empty.'
                }
            };
        }

        try {
            const source = BlobServiceClient.fromConnectionString(
                process.env.SOURCE_STORAGE_CONNECTION
            );
            const destination = BlobServiceClient.fromConnectionString(
                process.env.DESTINATION_STORAGE_CONNECTION
            );

            const uploadOptions = {
                blobHTTPHeaders: {
                    blobContentType: contentType
                }
            };

            await source
                .getContainerClient('original-images')
                .getBlockBlobClient(fileName)
                .uploadData(image, uploadOptions);

            await destination
                .getContainerClient('original-images')
                .getBlockBlobClient(fileName)
                .uploadData(image, uploadOptions);

            context.log(`Original image uploaded to both accounts (${image.length} bytes).`);
        } catch (error) {
            context.error('Image upload failed.', error?.code || error?.name || 'UnknownError');
            return {
                status: 500,
                jsonBody: {
                    originalFilename: fileName,
                    originalSizeBytes: image.length,
                    compressedSizeBytes: null,
                    compressionPercentage: null,
                    executionStatus: 'upload_failed',
                    message: 'The original image could not be saved to both storage accounts.'
                }
            };
        }

        let compressionKey;
        let failureDiagnostics;
        try {
            const compressionUrl = process.env.COMPRESSION_FUNCTION_URL?.trim();
            compressionKey = process.env.COMPRESSION_FUNCTION_KEY?.trim();

            context.log('Compression function setting availability.', JSON.stringify({
                COMPRESSION_FUNCTION_URL: Boolean(compressionUrl),
                COMPRESSION_FUNCTION_KEY: Boolean(compressionKey)
            }));

            if (!compressionUrl || !compressionKey) {
                throw new Error('Compression function configuration is missing.');
            }

            const compressionResponse = await fetch(compressionUrl, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-functions-key': compressionKey
                },
                body: JSON.stringify({ filename: fileName }),
                signal: AbortSignal.timeout(230_000)
            });

            const responseBody = await compressionResponse.text();
            const sanitizedResponseBody = sanitizeDiagnosticText(responseBody, [
                compressionKey,
                process.env.SOURCE_STORAGE_CONNECTION,
                process.env.DESTINATION_STORAGE_CONNECTION
            ]);
            const responseBodyTruncated = sanitizedResponseBody.length > 2000;
            const loggedResponseBody = sanitizedResponseBody.slice(0, 2000);
            let compressionResult;
            try {
                compressionResult = JSON.parse(responseBody);
            } catch {
                compressionResult = null;
            }

            if (!compressionResponse.ok) {
                failureDiagnostics = {
                    httpStatus: compressionResponse.status,
                    responseBody: loggedResponseBody,
                    responseBodyTruncated
                };
                throw new Error(`Compression function returned HTTP ${compressionResponse.status}.`);
            }

            if (!compressionResult || typeof compressionResult !== 'object') {
                failureDiagnostics = {
                    httpStatus: compressionResponse.status,
                    responseBody: loggedResponseBody,
                    responseBodyTruncated
                };
                throw new Error('Compression function returned an invalid JSON response.');
            }

            if (compressionResult.executionStatus !== 'completed') {
                failureDiagnostics = {
                    httpStatus: compressionResponse.status,
                    responseBody: loggedResponseBody,
                    responseBodyTruncated
                };
                throw new Error(
                    `Compression function reported executionStatus "${compressionResult.executionStatus || 'missing'}".`
                );
            }

            return {
                status: 200,
                jsonBody: {
                    originalFilename: fileName,
                    originalSizeBytes: image.length,
                    compressedSizeBytes: compressionResult.compressedSizeBytes,
                    compressionPercentage: compressionResult.compressionPercentage,
                    compressedFilename: compressionResult.compressedFilename,
                    executionStatus: 'completed'
                }
            };
        } catch (error) {
            context.error('Image compression invocation failed.', JSON.stringify({
                ...getErrorDetails(error, [
                    compressionKey,
                    process.env.SOURCE_STORAGE_CONNECTION,
                    process.env.DESTINATION_STORAGE_CONNECTION
                ]),
                ...failureDiagnostics
            }));
            return {
                status: 502,
                jsonBody: {
                    originalFilename: fileName,
                    originalSizeBytes: image.length,
                    compressedSizeBytes: null,
                    compressionPercentage: null,
                    executionStatus: 'compression_failed',
                    message: 'The original image was saved, but compression did not complete.'
                }
            };
        }
    }
});
