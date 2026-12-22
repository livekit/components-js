// source code adapted from https://github.com/sindresorhus/email-regex due to ESM import incompatibilities when trying to serve a CJS version of components

// the local part is capped at 256 characters (an address allows 64): without a cap, every start in
// a long word with no `@` in it rescans the rest of the word
// it does not start with a bracket or quote around the address, only with the quote of a quoted name
const local = '(?:"(?=[^\\s@]{0,254}"@)|[^\\.\\s@:,;"\'(<[])(?:[^\\s@:]{0,254}[^\\s@:\\.])?';
// the domain leaves out the punctuation around the address, an address literal keeps its brackets
const label = '[^\\.\\s@,;:!?"\'()<>[\\]]+';
const domain = `(?:\\[[^\\s@\\]]+\\]|${label}(?:\\.${label})*)`;
const regex = `${local}@${domain}`;

function createEmailRegExp({ exact }: { exact?: boolean } = {}) {
  return exact ? new RegExp(`^${regex}$`) : new RegExp(regex, 'g');
}
export { createEmailRegExp };
