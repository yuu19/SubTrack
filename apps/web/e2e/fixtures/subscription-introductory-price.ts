import { fileURLToPath } from 'node:url';

export const introductoryPriceImage = fileURLToPath(
	new URL('./subscription-introductory-price.png', import.meta.url)
);

export const introductoryPriceDraft = {
	serviceName: 'Kumo Reader',
	planName: null,
	recurringAmount: 1200,
	currentCharge: 500,
	currency: 'JPY',
	cycle: 'monthly',
	firstPayment: null,
	nextBilling: '2099-02-15',
	previousPayment: null,
	trialEnd: null,
	contractStart: null,
	receiptIssued: null
};
