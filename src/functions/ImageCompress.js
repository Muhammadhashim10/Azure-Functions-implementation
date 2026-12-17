const { app } = require('@azure/functions');
const { BlobServiceClient } = require('@azure/storage-blob');
const sharp = require('sharp');
const path = require('path');

function sanitizeDiagnosticText(value, secrets) {
    let text = String(value ?? '');
    for (const secret of secrets) {
        if (secret) {
            text = text.split(secret).join('[REDACTED]');
        }
    }
    return text;
}

function getErrorDetails(error, depth = 0) {
    const secrets = [
        process.env.SOURCE_STORAGE_CONNECTION,
        process.env.DESTINATION_STORAGE_CONNECTION
    ];
    const details = {
        name: sanitizeDiagnosticText(error?.name || 'UnknownError', secrets),
        message: sanitizeDiagnosticText(error?.message || String(error), secrets)
    };

    if (error?.code) {
        details.code = sanitizeDiagnosticText(error.code, secrets);
    }
    if (error?.cause && depth < 3) {
        details.cause = getErrorDetails(error.cause, depth + 1);
    }

    return details;
}

app.http('ImageCompress', {
    methods: ['POST'],
    authLevel: 'function',

    handler: async (request, context) => {
        let payload;
        try {
            payload = await request.json();
        } catch {
            return {
                status: 400,
                jsonBody: {
                    executionStatus: 'invalid_request',
                    message: 'Request body must be valid JSON.'
                }
            };
        }

        const fileName = payload?.filename;
        if (
            typeof fileName !== 'string' ||
            fileName.length === 0 ||
            fileName.length > 255 ||
            fileName === '.' ||
            fileName === '..' ||
            /[\\/\u0000-\u001f]/.test(fileName)
        ) {
            return {
                status: 400,
                jsonBody: {
                    executionStatus: 'invalid_request',
                    message: 'Provide a valid filename in the JSON body.'
                }
            };
        }

        let originalImage;
        try {
            const source = BlobServiceClient.fromConnectionString(
                process.env.SOURCE_STORAGE_CONNECTION
            );
            const sourceBlob = source
                .getContainerClient('original-images')
                .getBlockBlobClient(fileName);

            originalImage = await sourceBlob.downloadToBuffer();
        } catch (error) {
            context.error(
                'Failed to download the original image.',
                JSON.stringify(getErrorDetails(error))
            );
            return {
                status: 500,
                jsonBody: {
                    originalFilename: fileName,
                    executionStatus: 'download_failed',
                    message: 'The original image could not be downloaded.'
                }
            };
        }

        let compressedImage;
        try {
            compressedImage = await sharp(originalImage)
                .rotate()
                .resize({
                    width: 1280,
                    withoutEnlargement: true
                })
                .flatten({ background: '#ffffff' })
                .jpeg({
                    quality: 70,
                    mozjpeg: true
                })
                .toBuffer();
        } catch (error) {
            context.error(
                'Image processing failed.',
                JSON.stringify(getErrorDetails(error))
            );
            return {
                status: 422,
                jsonBody: {
                    originalFilename: fileName,
                    executionStatus: 'compression_failed',
                    message: 'The downloaded file could not be compressed as an image.'
                }
            };
        }

        const compressedFilename = `${path.parse(fileName).name}.jpg`;
        try {
            const destination = BlobServiceClient.fromConnectionString(
                process.env.DESTINATION_STORAGE_CONNECTION
            );
            await destination
                .getContainerClient('compressed-images')
                .getBlockBlobClient(compressedFilename)
                .uploadData(compressedImage, {
                    blobHTTPHeaders: {
                        blobContentType: 'image/jpeg'
                    }
                });
        } catch (error) {
            context.error(
                'Failed to save the compressed image.',
                JSON.stringify(getErrorDetails(error))
            );
            return {
                status: 500,
                jsonBody: {
                    originalFilename: fileName,
                    compressedFilename,
                    executionStatus: 'save_failed',
                    message: 'The compressed image could not be saved.'
                }
            };
        }

        const compressionPercentage =
            ((originalImage.length - compressedImage.length) / originalImage.length) * 100;

        context.log(
            `Image compressed: ${originalImage.length} to ${compressedImage.length} bytes.`
        );

        return {
            status: 200,
            jsonBody: {
                originalFilename: fileName,
                originalSizeBytes: originalImage.length,
                compressedSizeBytes: compressedImage.length,
                compressionPercentage: Number(compressionPercentage.toFixed(2)),
                compressedFilename,
                executionStatus: 'completed'
            }
        };
    }
});
