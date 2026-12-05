// ---------------------------------------------------------------------------
// 1v1 VERSUS — the Send-a-Wave catalogue.
//
// Spending gold sends extra enemies into the opponent's portal and raises your
// own future income. Every value here is re-checked on the receiving side and
// in Postgres, because the send travels over the wire: a client that could
// invent a cost or an income could simply win.
// ---------------------------------------------------------------------------
export const ATTACKS = {
  scout: {
    key: 'scout', name: 'RUSH SCOUTS', glyph: '➤', color: '#fbbf24',
    cost: 40, income: 5,
    desc: 'Six fast runners at the rival core. +5 wave income.',
    groups: [['runner', 6, 0.45]]
  },
  shield: {
    key: 'shield', name: 'SHIELD SQUAD', glyph: '🛡', color: '#94a3b8',
    cost: 90, income: 12,
    desc: 'Three Shieldbearers with bubbles. +12 wave income.',
    groups: [['shield', 3, 1.4]]
  },
  saboteur: {
    key: 'saboteur', name: 'EMP SABOTEUR', glyph: '⚡', color: '#c084fc',
    cost: 140, income: 18,
    desc: 'A Disruptor that stuns every rival tower it passes. +18 wave income.',
    groups: [['emp', 1, 1], ['runner', 4, 0.6]]
  },
  jammer: {
    key: 'jammer', name: 'FOG JAMMER', glyph: '🌫', color: '#7ee7ff',
    cost: 160, income: 0,
    desc: 'Dims the rival grid for 5s. No income, pure sabotage.',
    fog: 5,
    groups: []
  }
};

export const ATTACK_ORDER = ['scout', 'shield', 'saboteur', 'jammer'];

export const MAX_INCOME_PER_WAVE = 400;

/**
 * Validate a send request. Returns the normalised order or a reason, so the
 * UI and the receiving host apply exactly the same rules.
 */
export function resolveAttack(kind, affording, incomeSoFar = 0) {
  const spec = ATTACKS[kind];
  if (!spec) return { ok: false, msg: 'Unknown attack' };
  if (typeof affording !== 'function') return { ok: false, msg: 'No bank' };
  if (!affording(spec.cost)) return { ok: false, msg: 'Not enough gold' };
  const next = (Number(incomeSoFar) || 0) + spec.income;
  if (next > MAX_INCOME_PER_WAVE) return { ok: false, msg: 'Income cap reached' };
  return { ok: true, spec, cost: spec.cost, income: spec.income, fog: spec.fog || 0 };
}

/**
 * Apply a received attack to a game. The sender is untrusted, so the kind is
 * re-resolved against the catalogue and the fog length is clamped to the spec
 * (never to whatever number arrived on the wire).
 */
export function applyAttack(game, kind) {
  const spec = ATTACKS[kind];
  if (!game || !spec) return { ok: false };
  for (const [type, count, gap] of spec.groups) {
    const n = Math.max(0, Math.min(60, Math.floor(Number(count) || 0)));
    if (!n) continue;
    game.pendingRaids.push({ kind: null, groups: [[type, n, Math.max(0.1, Number(gap) || 1)]] });
  }
  if (spec.fog) game.fogT = Math.max(game.fogT || 0, Math.min(12, spec.fog));
  game.post?.('banner', '⚔ ' + spec.name + ' incoming', 11 * 44, 3 * 44);
  return { ok: true, spec };
}
