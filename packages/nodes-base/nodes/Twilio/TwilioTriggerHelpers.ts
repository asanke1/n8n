import { createHash, createHmac } from 'crypto';
import type { IWebhookFunctions } from 'n8n-workflow';

import { verifySignature as verifySignatureGeneric } from '../../utils/webhook-signature-verification';

/**
 * Verifies the Twilio Event Streams webhook signature.
 *
 * Twilio Event Streams webhooks use the following verification:
 * 1. The request body is hashed with SHA-256, base64 encoded, and sent as `bodySHA256` query parameter
 * 2. The URL (with bodySHA256 query param) is signed with HMAC-SHA1 using the Auth Token
 * 3. The signature is sent in the `X-Twilio-Signature` header, base64 encoded
 *
 * @see https://www.twilio.com/docs/usage/webhooks/webhooks-security
 * @see https://www.twilio.com/en-us/blog/validate-twilio-event-streams-webhooks-php
 *
 * @returns true if the signature is valid, false otherwise
 * @returns true if no auth token is available (shouldn't happen, but for safety)
 */
export async function verifySignature(this: IWebhookFunctions): Promise<boolean> {
	const req = this.getRequestObject();
	const credentials = await this.getCredentials<{
		accountSid: string;
		authType: 'authToken' | 'apiKey';
		authToken?: string;
		apiKeySid?: string;
		apiKeySecret?: string;
	}>('twilioApi');

	// Get the auth token - this is required for signature verification
	// Note: For API Key authentication, the authToken may not be available
	// In that case, we skip signature verification (backwards compatibility)
	const authToken = credentials.authToken;

	// Get the webhook URL - we need to reconstruct the full URL with query params
	const webhookUrl = buildWebhookUrl(req);

	// Check if this is a JSON body request (Event Streams uses bodySHA256)
	const bodySHA256Param = req.query?.bodySHA256 as string | undefined;
	const hasBodySHA256 = typeof bodySHA256Param === 'string' && bodySHA256Param.length > 0;

	return verifySignatureGeneric({
		getExpectedSignature: () => {
			if (!authToken || typeof authToken !== 'string') {
				return null;
			}

			// For JSON bodies (Event Streams), we also need to verify the body hash
			if (hasBodySHA256) {
				const rawBody = getRawBodyAsString(req);
				if (!rawBody) {
					return null;
				}

				// Verify body SHA-256 matches the query parameter
				const expectedBodyHash = createHash('sha256')
					.update(Buffer.from(rawBody, 'utf-8'))
					.digest('base64');

				if (bodySHA256Param !== expectedBodyHash) {
					// Body hash doesn't match - request is invalid
					return null;
				}
			}

			// Compute the HMAC-SHA1 signature of the URL
			// For JSON requests: URL includes bodySHA256 query param
			// For form requests: URL would have params appended (but Event Streams uses JSON)
			const signature = createHmac('sha1', authToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			return signature;
		},
		skipIfNoExpectedSignature:
			!authToken || typeof authToken !== 'string' || credentials.authType === 'apiKey',
		getActualSignature: () => {
			const twilioSignature = req.header('x-twilio-signature');
			return typeof twilioSignature === 'string' ? twilioSignature : null;
		},
	});
}

/**
 * Build the full webhook URL with query parameters.
 * This is needed because Twilio uses the exact URL (including query params) for signature calculation.
 */
function buildWebhookUrl(req: {
	protocol?: string;
	originalUrl?: string;
	headers?: Record<string, string | string[] | undefined>;
}): string {
	const getHeader = (name: string): string | undefined => {
		const value = req.headers?.[name];
		return Array.isArray(value) ? value[0] : value;
	};

	// Use x-forwarded-proto if available (for proxied requests), otherwise use protocol
	const protocol = getHeader('x-forwarded-proto') ?? req.protocol ?? 'https';
	const host = getHeader('host') ?? '';
	const path = req.originalUrl ?? '';

	return `${protocol}://${host}${path}`;
}

/**
 * Get the raw body as a string for hash verification.
 */
function getRawBodyAsString(req: {
	rawBody?: Buffer | string;
	body?: unknown;
}): string | null {
	if (Buffer.isBuffer(req.rawBody)) {
		return req.rawBody.toString('utf-8');
	}
	if (typeof req.rawBody === 'string') {
		return req.rawBody;
	}
	// Fallback to stringified body if rawBody is not available
	if (req.body !== undefined) {
		return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
	}
	return null;
}
