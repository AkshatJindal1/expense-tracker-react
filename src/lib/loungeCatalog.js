// Lounge benefits of known credit cards, offered as one-tap suggestions on
// the Lounge access page for cards whose account name matches. Gathered
// from public reviews in December 2026: banks change these often, and the
// notes say what to check. Pure: no Firestore or React.

export const CATALOG_CHECKED = 'December 2026';

const CATALOG = [
  {
    card: 'ICICI Emeralde Private Metal',
    match: /emerald/i,
    lounges: [
      {
        program: 'Priority Pass',
        kind: 'unlimited',
        notes: 'International lounges. Guest visits are charged.',
      },
      {
        program: 'Card itself',
        kind: 'unlimited',
        notes:
          'Domestic lounges in India, by swiping the card. No quarterly spend condition.',
      },
    ],
  },
  {
    card: 'Axis Magnus Burgundy',
    match: /magnus/i,
    lounges: [
      {
        program: 'Priority Pass',
        kind: 'unlimited',
        notes:
          'International only: not valid at Indian lounges since 28 Aug 2026. 4 guest visits a year.',
      },
      {
        program: 'Card itself',
        kind: 'unlimited',
        spendNeeded: 50000,
        spendWindow: 'last3Months',
        notes:
          'Domestic lounges by swiping the card. Sources disagree on the spend condition: check with Axis.',
      },
    ],
  },
  {
    card: 'HSBC TravelOne',
    match: /travel ?one/i,
    lounges: [
      {
        program: 'Card itself',
        kind: 'counted',
        allowance: 6,
        period: 'year',
        notes:
          'Domestic lounges. Check whether it resets by calendar or card year.',
      },
      {
        program: 'LoungeKey',
        kind: 'counted',
        allowance: 4,
        period: 'year',
        notes: 'International lounges.',
      },
    ],
  },
];

/**
 * Suggested lounge entries for the user's open credit cards that don't have
 * that program yet, minus `skipped` keys ("cardId|program").
 * @returns {{ key: string, card: string, lounge: object }[]}
 */
export const suggestLounges = (cards, lounges, skipped = new Set()) => {
  const have = new Set(lounges.map((l) => `${l.cardId}|${l.program}`));
  const out = [];
  for (const card of cards) {
    const known = CATALOG.find((entry) => entry.match.test(card.name));
    if (!known) continue;
    for (const lounge of known.lounges) {
      const key = `${card.id}|${lounge.program}`;
      if (have.has(key) || skipped.has(key)) continue;
      out.push({
        key,
        card: known.card,
        lounge: { cardId: card.id, ...lounge },
      });
    }
  }
  return out;
};
