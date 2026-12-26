/** Canonical allergen vocabulary = the dataset's: dairy, gluten, soy, peanut, tree_nut, egg, shellfish. */
const ALIASES: Record<string, string[]> = {
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts', 'moongphali', 'mungfali'],
  tree_nut: ['tree_nut', 'tree nut', 'tree nuts', 'treenut', 'treenuts', 'tree-nut', 'cashew', 'cashews', 'almond', 'almonds', 'walnut', 'walnuts', 'pistachio', 'hazelnut', 'kaju', 'badam'],
  dairy: ['dairy', 'milk', 'lactose', 'lactose intolerance', 'lactose intolerant', 'cheese', 'paneer', 'curd'],
  egg: ['egg', 'eggs', 'anda'],
  gluten: ['gluten', 'wheat', 'maida', 'celiac', 'coeliac'],
  soy: ['soy', 'soya', 'soybean', 'soybeans', 'tofu'],
  shellfish: ['shellfish', 'shell fish', 'crustacean', 'crustaceans', 'prawn', 'prawns', 'shrimp', 'crab', 'lobster'],
  fish: ['fish'],
  sesame: ['sesame', 'til', 'tahini'],
};

const LOOKUP = new Map<string, string>();
for (const [canon, list] of Object.entries(ALIASES)) for (const a of list) LOOKUP.set(a, canon);

/** "nuts" is ambiguous in everyday speech → treat as both tree nuts and peanuts (safety first). */
const EXPAND: Record<string, string[]> = { nut: ['tree_nut', 'peanut'], nuts: ['tree_nut', 'peanut'], seafood: ['shellfish', 'fish'] };

export function canonAllergens(input: unknown): string[] {
  const out = new Set<string>();
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[;,|]/) : [];
  for (const raw of list) {
    const s = String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
    if (!s) continue;
    if (EXPAND[s]) { EXPAND[s].forEach((x) => out.add(x)); continue; }
    out.add(LOOKUP.get(s) ?? LOOKUP.get(s.replace(/s$/, '')) ?? s.replace(/[\s-]+/g, '_'));
  }
  return [...out].sort();
}

/**
 * Safety net on top of the dataset's tags: if a dish NAME plainly names an allergenic food the tag list
 * forgot, we still block. Deliberately narrow — only unambiguous food words — to avoid false positives.
 */
const NAME_TERMS: Record<string, RegExp> = {
  shellfish: /\b(prawn|prawns|shrimp|crab|lobster|squid|calamari|oyster)\b/i,
  fish: /\b(fish|salmon|tuna|pomfret|anchovy)\b/i,
  egg: /\b(egg|eggs|omelette|omelet)\b/i,
  peanut: /\b(peanut|peanuts|groundnut|satay)\b/i,
  dairy: /\b(paneer|cheese|butter|cream|ghee|curd|raita|lassi|rasmalai|kheer|malai|milk|custard|makhani)\b/i,
  gluten: /\b(naan|roti|paratha|kulcha|bhatura|bhature|bread|pasta|pav|maida|pizza|burger)\b/i,
  sesame: /\b(sesame|tahini)\b/i,
  soy: /\b(soy|soya|tofu)\b/i,
};

export function nameAllergens(name: string): string[] {
  return Object.entries(NAME_TERMS).filter(([, re]) => re.test(name)).map(([k]) => k);
}

export const NONVEG_NAME = /\b(chicken|mutton|lamb|prawn|prawns|crab|fish|keema|beef|pork|bacon|ham|salami|shrimp|lobster|squid)\b/i;
export const EGG_NAME = /\b(egg|eggs|omelette|omelet)\b/i;
export const VEG_OVERRIDE = /\b(veg|vegan|soya|soy|mock|plant)\b/i;
