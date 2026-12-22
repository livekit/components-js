import { describe, expect, it } from 'vitest';
import { createDefaultGrammar, tokenize } from './tokenizer';

describe('tokenize', () => {
  it('splits text around matches', () => {
    expect(tokenize('a foo b', { word: /foo/g })).toEqual([
      'a ',
      { type: 'word', content: 'foo' },
      ' b',
    ]);
  });

  it('drops matches nested inside an earlier, longer match', () => {
    const tokens = tokenize('abcdefghij', { outer: /abcdefghij/g, first: /cd/g, second: /gh/g });
    expect(tokens).toEqual([{ type: 'outer', content: 'abcdefghij' }]);
  });

  it('does not duplicate text when several matches overlap one match', () => {
    const input = 'xx abcdefghij yy';
    const tokens = tokenize(input, { outer: /abcdefghij/g, first: /cd/g, second: /gh/g });
    const rebuilt = tokens.map((t) => (typeof t === 'string' ? t : t.content)).join('');
    expect(rebuilt).toBe(input);
  });

  it('takes an email address out of the punctuation around it', () => {
    const email = { type: 'email', content: 'jane@livekit.io' };
    const cases = [
      ['Write to ', ', please'],
      ['Is it ', '?'],
      ['Support (', ') can help'],
      ['Jane <', '> wrote'],
      ['It is "', '" now'],
    ];
    for (const [before, after] of cases) {
      const input = `${before}${email.content}${after}`;
      expect(tokenize(input, createDefaultGrammar())).toEqual([before, email, after]);
    }
  });
});
