// The browser and the Worker both validate { version, name, replay }.
// This module must remain independent of browser configuration and server moderation.
export const SUBMISSION_VERSION = 1;
export const NAME_MAX_LENGTH = 16;
export const NAME_PATTERN = new RegExp(String.raw`^[\p{L}\p{N} _-]{1,${NAME_MAX_LENGTH}}$`, 'u');

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0]/u;
const VISIBLE = /[\p{L}\p{N}]/u;

// Letters and digits that are drawn as a dot or colon. Lisu, Arabic, Korean and other scripts
// need them, but none of those has capitals. Between cased letters or plain digits they fake
// an address, as in "evil\uA4F8com". The bare \. finds digits that carry a full stop.
const DOT_LIKE = String.raw`[\u02D0\u02D1\u0660\u06F0\u0971\u119E\u1427\u18DF\u1C78-\u1C7A\uA4F8-\uA4FD\uA78F]`;
const FAKE_DOT = new RegExp(String.raw`\.|[\p{LC}\d]${DOT_LIKE}+[\p{LC}\d]`, 'u');

/** Normalize before counting code points. Hangul fillers match the letter class. */
export function normalizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!NAME_PATTERN.test(name) || INVISIBLE.test(name) || !VISIBLE.test(name)) return null;
  // NFKC folds bold and fullwidth letters. The returned name keeps them.
  if (FAKE_DOT.test(name.normalize('NFKC'))) return null;
  return name;
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
