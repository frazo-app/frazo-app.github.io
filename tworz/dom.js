// Small helpers shared by app.js and the inline modules of index.html (one copy, no other restructuring).

export const $ = (id) => document.getElementById(id);

/** Polish plural: 1 pozycja, 2-4 pozycje (not 12-14), else pozycji. */
export function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}
