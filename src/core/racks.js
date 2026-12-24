/** Rack positions are written "R1 A1 L1": rack 1, section A1, level 1. */
export const rackCode = (r, s, l) => `R${r} A${s} L${l}`;
export function parseRack(code) {
  const m = String(code ?? '').trim().match(/^R\s*(\d{1,3})[\s-]*A\s*(\d{1,2})[\s-]*L\s*(\d{1,2})$/i);
  return m && { rack: +m[1], section: +m[2], level: +m[3] };
}
/** "r1-a1-l1" and "R1A1L1" become "R1 A1 L1". Other names are left as they are. */
export const tidyLocation = v => { const p = parseRack(v); return p ? rackCode(p.rack, p.section, p.level) : v; };
