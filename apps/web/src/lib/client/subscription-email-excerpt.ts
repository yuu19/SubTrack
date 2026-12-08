import { maxEmailExcerptLength, maxEmlBytes } from '@subtrack/schemas/subscription-email-draft';

function plainText(html: string) {
	// Template contents remain inert. Do not attach any part of the email to the document.
	const template = document.createElement('template');
	template.innerHTML = html;
	for (const element of template.content.querySelectorAll(
		'head, script, style, template, [hidden]'
	)) {
		element.remove();
	}
	for (const element of template.content.querySelectorAll('p, div, br, tr, td, th, li')) {
		element.after('\n');
	}
	return template.content.textContent ?? '';
}

export async function readSubscriptionEmailExcerpt(file: File) {
	if (!/\.eml$/i.test(file.name) || file.size === 0 || file.size > maxEmlBytes) return null;
	try {
		const { default: PostalMime } = await import('postal-mime');
		const mail = await PostalMime.parse(await file.arrayBuffer(), {
			forceRfc822Attachments: true,
			maxNestingDepth: 20,
			maxHeadersSize: 64 * 1024,
			maxPartCount: 100
		});
		if (!mail.headers.some(({ key }) => key === 'from' || key === 'subject')) return null;
		const body = mail.text?.trim() || (mail.html ? plainText(mail.html).trim() : '');
		if (!body) return null;
		const sentAt = mail.date && Number.isFinite(Date.parse(mail.date)) ? mail.date : null;
		return [sentAt && `Sent at (UTC): ${sentAt}`, mail.subject, body]
			.filter(Boolean)
			.join('\n\n')
			.slice(0, maxEmailExcerptLength)
			.replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, '[link removed]')
			.replace(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi, '[email removed]')
			.replace(
				/^(?:\s*)(?:order (?:number|no\.?|id)|invoice (?:number|no\.?|id)|注文番号|請求書番号)\s*[:：#]?[^\r\n]*/gim,
				'[reference removed]'
			)
			.slice(0, maxEmailExcerptLength)
			.trim();
	} catch {
		return null;
	}
}
