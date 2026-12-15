import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// This preference belongs to the device, independently of task sync.
export const useTitlePreference = create<{
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}>()(persist((set) => ({
  enabled: true,
  setEnabled: (enabled) => set({ enabled }),
}), { name: 'settings.shortenTaskTitles' }));

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const person = "([\\p{L}][\\p{L}’'-]+(?:\\s+[\\p{L}][\\p{L}’'-]+)??)";
const context = '\\s+(?:about|regarding|concerning|to|on|re:|for|before|after|so that)\\s+\\S';
const contact = new RegExp(
  '^(?:(?:send|write|draft) (?:an? |the )?(e-?mail|text(?: message)?|message) to ' +
  '|(e-?mail|text|message|call|phone|contact|follow up with|meet with) )' + person + context, 'iu',
);
const recipientFirst = new RegExp('^send ' + person + ' (?:an? |the )?(e-?mail|text(?: message)?|message)' + context, 'iu');
const errandWithCompanion = new RegExp("^go to the ([\\p{L}’'-]+(?: [\\p{L}’'-]+){0,2}) with " + person + '\\.?$', 'iu');
const pickupOrDropoff = /^(pick up|drop off) (?:(?:my|our|the|a|an|some) )?([\p{L}\p{N}’'-]+(?: [\p{L}\p{N}’'-]+){0,2}?) (?:at|from|to) \S/iu;
const caseWithOrganization = /^(open|file|start) (?:(?:a|the) )?(case|claim|complaint|ticket) (?:with(?: the)?|at(?: the)?|the the) (.+?)\.?$/i;
const organizationName = /^(?:[A-Z][A-Z0-9]{1,9}|\p{Lu}[\p{L}’'-]+(?: \p{Lu}[\p{L}’'-]+)?)$/u;
const ambiguousPerson = /\b(?:a|an|the|it|you|your|my|our|him|her|them|me|someone|somebody|who|what|to|with|or|and|back|off|about|regarding|for|on|at|that|this|there|when|if|now|today|tomorrow)\b/i;
const actions = /^(?:arrange|book|buy|check|clean|complete|confirm|create|draft|edit|file|find|finish|fix|make|order|organize|pay|pick up|plan|prepare|print|read|renew|repair|research|review|schedule|send|submit|update|write)\s/i;

function actionText(title: string) {
  const text = title.trim().replace(/\s+/g, ' ');
  if (text.length > 500 ||
      /[?;!@#\n]|:\/\/|\.\s|\b(?:never|not|no|don['’]t|can['’]t|avoid|maybe|unless|if|or|instead|then|and)\b/i.test(title)) return '';
  return text.replace(/^(?:please |remind me to |i (?:need|have|want) to )/i, '')
    .replace(/^pickup (?=(?:my|our|the|a|an|some) )/i, 'pick up ')
    .replace(/^open up (?=(?:a|the) (?:case|claim|complaint|ticket)\b)/i, 'open ');
}

function ruleTitle(text: string) {
  const errand = errandWithCompanion.exec(text);
  if (errand && !ambiguousPerson.test(errand[2])) {
    const [, destination, companion] = errand;
    return capitalize(destination) + ' with ' + companion.split(' ').map(capitalize).join(' ');
  }
  const trip = pickupOrDropoff.exec(text);
  if (trip) {
    const [, action, item] = trip;
    return capitalize(action) + ' ' + item;
  }
  const request = caseWithOrganization.exec(text);
  if (request && organizationName.test(request[3])) {
    const [, action, type, organization] = request;
    return capitalize(action) + ' ' + organization + ' ' + type.toLowerCase();
  }
  if (text.length < 32 || text.split(' ').length < 6) return;
  const direct = contact.exec(text);
  const reverse = recipientFirst.exec(text);
  const recipient = direct?.[3] ?? reverse?.[1];
  if (recipient) {
    if (ambiguousPerson.test(recipient)) return;
    const method = (direct?.[1] ?? direct?.[2] ?? reverse![2]).toLowerCase()
      .replace('e-mail', 'email').replace('text message', 'text').replace('phone', 'call');
    const verb = /^draft /i.test(text) ? 'Draft ' + method + ' to' : capitalize(method);
    return verb + ' ' + recipient.split(' ').map(capitalize).join(' ');
  }
  if (!actions.test(text)) return;
  const [core] = text.split(/\s+(?:before|after|because|so (?:that|we|i)|in time for|by (?:the end of|next|tomorrow))\s+/i);
  if (!core.includes(' ') || core.split(' ').length > 5 || /\b(?:the|a|an|to|for|it|this|that|them|and|with|on|of)$/i.test(core)) return;
  return capitalize(core);
}

function withOriginal(original: string, details: string, title: string) {
  return {
    title,
    details: !details || details.includes(original) ? details || original : details + '\n\n' + original,
  };
}

export function captureTitle(title: string, details = '') {
  if (useTitlePreference.getState().enabled) {
    const short = ruleTitle(actionText(title));
    // Titles stay at three words or fewer; longer rule results fall through to the model.
    if (short && short.split(' ').length <= 3 && short.length <= 40 && short.length <= title.length * 0.75) {
      return withOriginal(title, details, short);
    }
  }
  return { title, details };
}

// The model may only select one to three words from one clear action, in order.
// Reject invented words, reordering, a bare verb, explanations and partial clauses.
export async function suggestTitle(title: string, details: string, suggest: (text: string) => Promise<string | undefined>, tryShortPhrases = false) {
  if (!useTitlePreference.getState().enabled || title.length < (tryShortPhrases ? 20 : 32)) return;
  const text = actionText(title);
  if ((!tryShortPhrases && !actions.test(text)) || text.split(' ').length < (tryShortPhrases ? 4 : 5) ||
      /\b(?:him|her|them|it|someone|somebody)\b/i.test(text)) return;
  const result = (await suggest(text))?.trim();
  if (!result || result.length > 40 || result.length > title.length * (tryShortPhrases ? 0.85 : 0.7) ||
      !/^[\p{L}\d’'-]+(?: [\p{L}\d’'-]+){0,2}$/u.test(result) ||
      /\b(?:the|a|an|to|for|it|this|that|them|and|with|on|of|before|after|by)$/i.test(result)) return;
  const source = text.toLowerCase().replace(/[,.]/g, '').split(' ');
  const words = result.toLowerCase().split(' ');
  if (words.length === 1 && words[0] === source[0]) return;
  let index = -1;
  for (const word of words) {
    const previous = index;
    index = source.indexOf(word, index + 1);
    if (index < 0) return;
    // "Make friend" from "make a friend" reads as broken English; keep the original.
    if (previous >= 0 && index === previous + 2 && /^(?:a|an)$/.test(source[previous + 1])) return;
  }
  return withOriginal(title, details, capitalize(result));
}
