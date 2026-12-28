// The browser and the Worker both validate { version, name, replay }.
// This module must remain independent of browser configuration and server moderation.
export const SUBMISSION_VERSION = 1;
export const NAME_MAX_LENGTH = 16;
export const NAME_PATTERN = new RegExp(String.raw`^[\p{L}\p{N} _-]{1,${NAME_MAX_LENGTH}}$`, 'u');

// Long runs of mixed accents are slow to normalize. Fully decomposed, 16 letters take at most 96
// units.
const RAW_MAX_LENGTH = 256;

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0]/u;
const VISIBLE = /[\p{L}\p{N}]/u;

// Letters and digits that are drawn as a dot, from Arabic, Korean, Cree, Lisu and rarer scripts.
// In a real name they stand beside caseless letters or other digits. With a cased letter on one
// side and a cased letter or plain digit on the other, one fakes an address: "evil\uA4F8com".
const DOT_LIKE =
  String.raw`[\u0660\u06F0\u0887\u0971\u119E\u1427\u18DF\u1C78-\u1C7A\uA4F8-\uA4FD\uA537\uA78F` +
  String.raw`\u{109F6}\u{11066}\u{111D0}\u{116C0}\u{11AEF}\u{169F9}\u{1BC00}\u{1BC84}\u{1BC94}\u{1D2E1}\u{1ECAE}]`;

// Two plain digits may have one between them, as in the Korean date "3\u318D1". The bare \. finds
// digits that carry a full stop.
const FAKE_DOT = new RegExp(String.raw`\.|\p{LC}${DOT_LIKE}+[\p{LC}\d]|\d${DOT_LIKE}+\p{LC}`, 'u');

/** Normalize before counting code points. Hangul fillers match the letter class. */
export function normalizeName(raw) {
  if (typeof raw !== 'string' || raw.length > RAW_MAX_LENGTH) return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!NAME_PATTERN.test(name) || INVISIBLE.test(name) || !VISIBLE.test(name)) return null;
  // Only the check uses NFKC. It turns U+2488 into "1." and U+318D, the Korean dot people type,
  // into the listed U+119E.
  if (FAKE_DOT.test(name.normalize('NFKC'))) return null;
  return name;
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
