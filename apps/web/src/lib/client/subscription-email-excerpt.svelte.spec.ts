import { expect, it } from 'vitest';
import { readSubscriptionEmailExcerpt } from './subscription-email-excerpt';
import { emailDraftFixtures } from '../../../../api/scripts/fixtures/email-drafts/cases';
import annual from '../../../../api/scripts/fixtures/email-drafts/harbor-annual.eml?raw';
import intro from '../../../../api/scripts/fixtures/email-drafts/cedar-intro-html.eml?raw';
import oneTime from '../../../../api/scripts/fixtures/email-drafts/pine-one-time.eml?raw';
import ambiguous from '../../../../api/scripts/fixtures/email-drafts/starboard-ambiguous.eml?raw';
import receipt from '../../../../api/scripts/fixtures/email-drafts/juniper-receipt.eml?raw';

const emails: Record<string, string> = {
	'harbor-annual.eml': annual,
	'cedar-intro-html.eml': intro,
	'pine-one-time.eml': oneTime,
	'starboard-ambiguous.eml': ambiguous,
	'juniper-receipt.eml': receipt
};

it.each(emailDraftFixtures)('$name の抜粋が評価用の入力と一致する', async ({ file, excerpt }) => {
	const eml = new File([emails[file]], file, { type: 'message/rfc822' });
	expect(await readSubscriptionEmailExcerpt(eml)).toEqual({ text: excerpt, truncated: false });
});
