import { describe, it, expect } from 'vitest';
import { isKnownPortalPlaceholder, tokenizePortalLink } from './portalPlaceholders';

describe('portalPlaceholders', () => {
  it('validates known placeholders and rejects invalid format+locale combination', () => {
    expect(isKnownPortalPlaceholder('clipboard | raw')).toBe(true);
    expect(isKnownPortalPlaceholder('date format="yyyy-MM-dd" offset="+1d"')).toBe(true);
    expect(isKnownPortalPlaceholder('date format="yyyy-MM-dd" locale="fr-FR"')).toBe(false);
    expect(isKnownPortalPlaceholder('unknown_token')).toBe(false);
  });

  it('tokenizes link into literal and placeholder segments', () => {
    const segments = tokenizePortalLink('https://translate.google.com/?text={Query}&op=translate');
    expect(segments).toEqual([
      { text: 'https://translate.google.com/?text=', isPlaceholder: false, isArgument: false },
      { text: '{Query}', isPlaceholder: true, isArgument: true },
      { text: '&op=translate', isPlaceholder: false, isArgument: false },
    ]);
  });
});
