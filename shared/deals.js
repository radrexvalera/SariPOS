// Mix-and-match bundle deals ("any 3 skewers for ₱100"), shared by the register and the server
// so the total on screen is exactly what gets charged.
//
// deal: { id, name, qty, price, item_ids: number[], category_ids: number[] }
// line: { item_id, category_id, base_price (unit price without paid add-ons), qty }
//
// Each unit belongs to at most one bundle. The most expensive eligible units are bundled first,
// which gives the customer the best price. Add-ons (extra sauce, etc.) are still charged normally.

const r2 = (n) => Math.round(n * 100) / 100;

export function eligible(deal, line) {
  return (deal.item_ids || []).includes(line.item_id) || (line.category_id != null && (deal.category_ids || []).includes(line.category_id));
}

export function applyDeals(lines, deals) {
  const left = lines.map((l) => l.qty);
  const out = [];
  for (const d of deals || []) {
    const size = Math.floor(Number(d.qty));
    if (!(size >= 2) || !(Number(d.price) >= 0)) continue;
    // Expand eligible lines into units, priciest first.
    const units = [];
    lines.forEach((l, i) => {
      if (!eligible(d, l)) return;
      for (let k = 0; k < Math.floor(left[i]); k++) units.push({ i, price: Number(l.base_price) || 0 });
    });
    const bundles = Math.floor(units.length / size);
    if (!bundles) continue;
    units.sort((a, b) => b.price - a.price);
    const used = units.slice(0, bundles * size);
    const regular = used.reduce((s, u) => s + u.price, 0);
    const amount = r2(regular - bundles * Number(d.price));
    if (amount <= 0) continue; // The deal would cost more than buying them separately.
    for (const u of used) left[u.i] -= 1;
    out.push({ id: `deal-${d.id}`, deal_id: d.id, name: bundles > 1 ? `${d.name} x${bundles}` : d.name, type: 'deal', bundles, amount });
  }
  return out;
}

// How many more eligible items complete the next bundle (for the "add 1 more" hint at the register).
export function dealHints(lines, deals) {
  const hints = [];
  for (const d of deals || []) {
    const size = Math.floor(Number(d.qty));
    if (!(size >= 2)) continue;
    const n = lines.reduce((s, l) => s + (eligible(d, l) ? Math.floor(l.qty) : 0), 0);
    const rem = n % size;
    if (n > 0 && rem > 0) hints.push({ id: d.id, name: d.name, need: size - rem });
  }
  return hints;
}
