import { createHash, createHmac } from 'crypto';

import { verifySignature } from '../TwilioTriggerHelpers';

describe('TwilioTriggerHelpers', () => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	let mockWebhookFunctions: any;

	const testAuthToken = 'test-auth-token-12345';
	const testBody = JSON.stringify([
		{
			specversion: '1.0',
			type: 'com.twilio.messaging.inbound-message.received',
			data: { body: 'Hello' },
		},
	]);

	// Pre-compute the body SHA-256 hash for test payloads
	const testBodyHash = createHash('sha256').update(Buffer.from(testBody, 'utf-8')).digest('base64');

	beforeEach(() => {
		jest.clearAllMocks();

		mockWebhookFunctions = {
			getRequestObject: jest.fn(),
			getCredentials: jest.fn(),
		};
	});

	describe('verifySignature', () => {
		it('should return true if no auth token is configured (API Key auth)', async () => {
			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'apiKey',
				apiKeySid: 'SK123',
				apiKeySecret: 'secret',
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockReturnValue(null),
				rawBody: testBody,
				query: {},
				protocol: 'https',
				originalUrl: '/webhook',
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(true);
		});

		it('should return true if signatures match for JSON body (Event Streams)', async () => {
			const webhookUrl = `https://example.com/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`;

			// Compute the expected signature
			const expectedSignature = createHmac('sha1', testAuthToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return expectedSignature;
					return null;
				}),
				rawBody: testBody,
				query: { bodySHA256: testBodyHash },
				protocol: 'https',
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`,
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(true);
		});

		it('should return false if signature does not match', async () => {
			const wrongSignature = 'wrongsignature1234567890';

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return wrongSignature;
					return null;
				}),
				rawBody: testBody,
				query: { bodySHA256: testBodyHash },
				protocol: 'https',
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`,
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(false);
		});

		it('should return false if body hash does not match bodySHA256 param', async () => {
			const wrongBodyHash = 'wronghash123456';
			const webhookUrl = `https://example.com/webhook?bodySHA256=${encodeURIComponent(wrongBodyHash)}`;

			// Compute signature with wrong body hash in URL
			const signature = createHmac('sha1', testAuthToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return signature;
					return null;
				}),
				rawBody: testBody,
				query: { bodySHA256: wrongBodyHash },
				protocol: 'https',
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(wrongBodyHash)}`,
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(false);
		});

		it('should return false if X-Twilio-Signature header is missing', async () => {
			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockReturnValue(null),
				rawBody: testBody,
				query: { bodySHA256: testBodyHash },
				protocol: 'https',
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`,
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(false);
		});

		it('should use x-forwarded-proto header when available (proxy scenario)', async () => {
			const webhookUrl = `https://example.com/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`;

			// Compute the expected signature with https protocol
			const expectedSignature = createHmac('sha1', testAuthToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return expectedSignature;
					return null;
				}),
				rawBody: testBody,
				query: { bodySHA256: testBodyHash },
				protocol: 'http', // Original protocol is http
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`,
				headers: {
					host: 'example.com',
					'x-forwarded-proto': 'https', // But forwarded as https
				},
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(true);
		});

		it('should handle Buffer rawBody', async () => {
			const bufferBody = Buffer.from(testBody, 'utf-8');
			const webhookUrl = `https://example.com/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`;

			const expectedSignature = createHmac('sha1', testAuthToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return expectedSignature;
					return null;
				}),
				rawBody: bufferBody,
				query: { bodySHA256: testBodyHash },
				protocol: 'https',
				originalUrl: `/webhook?bodySHA256=${encodeURIComponent(testBodyHash)}`,
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(true);
		});

		it('should handle requests without bodySHA256 query param', async () => {
			const webhookUrl = 'https://example.com/webhook';

			// Compute the expected signature for URL without bodySHA256
			const expectedSignature = createHmac('sha1', testAuthToken)
				.update(Buffer.from(webhookUrl, 'utf-8'))
				.digest('base64');

			mockWebhookFunctions.getCredentials.mockResolvedValue({
				accountSid: 'AC123',
				authType: 'authToken',
				authToken: testAuthToken,
			});
			mockWebhookFunctions.getRequestObject.mockReturnValue({
				header: jest.fn().mockImplementation((header: string) => {
					if (header.toLowerCase() === 'x-twilio-signature') return expectedSignature;
					return null;
				}),
				rawBody: testBody,
				query: {},
				protocol: 'https',
				originalUrl: '/webhook',
				headers: { host: 'example.com' },
			});

			const result = await verifySignature.call(mockWebhookFunctions);

			expect(result).toBe(true);
		});
	});
});
