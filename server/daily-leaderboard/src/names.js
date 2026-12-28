// Always normalize the submitted value again on the Worker. Reserved names, blocked
// terms and spelled-out web addresses are server-only, with rejection codes of their own.
export { NAME_MAX_LENGTH, normalizeName } from '../../../src/game/dailySubmission.js';

const RESERVED = new Set(['admin', 'administrator', 'moderator', 'mod', 'system', 'dicewars']);

const BLOCKED = ['fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'retard', 'rape'];

// Fold compatibility forms, accents and digits used as letters. The stored name stays NFC.
function fold(name) {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[0]/g, 'o')
    .replace(/[1|!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't');
}

export function isBlockedName(name) {
  const squashed = fold(name).replace(/[^a-z]/g, '');
  return RESERVED.has(squashed) || BLOCKED.some(word => squashed.includes(word));
}

// normalizeName leaves no dots, colons or slashes. This finds an address written without
// them, such as "www evil", "evil com" or "evildotgg". Names like sky_net and "ez gg" are
// ordinary, so those endings count only after "dot". A single letter before com is allowed
// for X-COM, and "evilcom" passes because it can't be told from "telecom".
const WEB_ADDRESS = /^(?:http|www[^w])|[a-z\d]{2}(?: (?:com|org)| ?dot ?(?:com|net|org|io|gg))$/;

export function isWebAddress(name) {
  const words = fold(name).replace(/[^\p{LC}\d]+/gu, ' ');
  return WEB_ADDRESS.test(words.trim());
}
