// Always normalize the submitted value again on the Worker. Reserved names, blocked
// terms and spelled-out web addresses are server-only, with rejection codes of their own.
export { NAME_MAX_LENGTH, normalizeName } from '../../../src/game/dailySubmission.js';

const RESERVED = new Set(['admin', 'administrator', 'moderator', 'mod', 'system', 'dicewars']);

const BLOCKED = ['fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'retard', 'rape'];

// Fold compatibility forms before removing separators. The stored name stays NFC.
function squash(name) {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[0]/g, 'o')
    .replace(/[1|!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[^a-z]/g, '');
}

export function isBlockedName(name) {
  const squashed = squash(name);
  return RESERVED.has(squashed) || BLOCKED.some(word => squashed.includes(word));
}

// normalizeName leaves no dots, colons or slashes, so an address has to be spelled out. It starts
// like one ("www evil", "httpsevil") or ends like one ("evil com", "evildotgg", "wwwevilcom").
// The patterns leave room for ordinary names. wwwlena has no gap after www, and in "www草www" it is
// Japanese laughter. X-COM has one letter before com. sky_net and "ez gg" have no "dot", and
// "Kim Dotcom" has a space on only one side of it. "evilcom" can't be told from "telecom", so it
// passes too.
const URL_START = /^[ _-]*(?:http[^\p{LC}\d]*|www[ _-]+)\p{LC}/iu;
const URL_END =
  /(?:^www.*|[\p{LC}\d]{2} )(?:com|org)$|[\p{LC}\d]{2}( ?)dot\1(?:com|net|org|io|gg)$/iu;

export function isWebAddress(name) {
  const text = name.normalize('NFKC');
  // A caseless letter may be drawn as the dot, so it counts as a gap. Digits other than a zero
  // for "o" stay digits, or David0710 would end in "dotio".
  const words = text
    .replace(/0/g, 'o')
    .replace(/^[ _-]+|[ _-]+$/g, '')
    .replace(/[^\p{LC}\d]+/gu, ' ');
  return URL_START.test(text) || URL_END.test(words);
}
