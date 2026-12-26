import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.js';
import { sanitizeText } from '../kernel/injection.js';
import { canonAllergens } from './allergens.js';
import { cityCentroids } from './geo.js';
import type { Dish, Restaurant, VegType } from './types.js';

const CATEGORY: Record<string, string[]> = {
  'Gulab Jamun': ['dessert', 'sweet'], Rasmalai: ['dessert', 'sweet'], 'Fruit Custard': ['dessert', 'sweet'],
  'Chocolate Brownie': ['dessert', 'sweet'], 'Peanut Chikki': ['dessert', 'sweet', 'snack'],
  'Paneer Biryani': ['biryani', 'rice', 'main'], 'Veg Dum Biryani': ['biryani', 'rice', 'main'], 'Egg Biryani': ['biryani', 'rice', 'main'],
  'Mutton Biryani': ['biryani', 'rice', 'main'], 'Hyderabadi Chicken Biryani': ['biryani', 'rice', 'main'],
  'Lemon Rice': ['rice', 'south indian', 'light'], 'Jeera Rice': ['rice', 'side'], 'Millet Khichdi': ['rice', 'light', 'healthy', 'comfort'],
  'Schezwan Fried Rice': ['chinese', 'rice', 'main'], 'Egg Fried Rice': ['chinese', 'rice', 'main'],
  'Chilli Paneer': ['chinese', 'starter'], 'Veg Manchurian': ['chinese', 'starter'], 'Veg Hakka Noodles': ['chinese', 'noodles', 'main'], 'Kung Pao Chicken': ['chinese', 'main'],
  'Masala Dosa': ['south indian', 'dosa', 'breakfast'], 'Mysore Masala Dosa': ['south indian', 'dosa', 'breakfast'],
  'Idli Sambar': ['south indian', 'light', 'breakfast'], 'Medu Vada': ['south indian', 'snack', 'breakfast'], 'Rava Upma': ['south indian', 'light', 'breakfast'],
  'Quinoa Salad': ['salad', 'light', 'healthy'], 'Sprouts Chaat': ['salad', 'light', 'healthy', 'snack', 'street food'],
  'Paneer Tikka Salad': ['salad', 'light', 'healthy'], 'Grilled Chicken Bowl': ['light', 'healthy', 'main'],
  'Pani Puri': ['street food', 'snack', 'chaat'], 'Bhel Puri': ['street food', 'snack', 'chaat'], 'Vada Pav': ['street food', 'snack'],
  Dabeli: ['street food', 'snack'], 'Pav Bhaji': ['street food', 'main'], 'Chicken Kathi Roll': ['street food', 'roll', 'snack'],
  'Butter Chicken': ['north indian', 'curry', 'main'], 'Dal Makhani': ['north indian', 'curry', 'dal', 'main'], 'Kadai Paneer': ['north indian', 'curry', 'main'],
  'Paneer Butter Masala': ['north indian', 'curry', 'main'], 'Rogan Josh': ['north indian', 'curry', 'main'], 'Chole Bhature': ['north indian', 'main'], 'Aloo Paratha': ['north indian', 'breakfast', 'bread'],
  'Prawn Curry': ['seafood', 'curry', 'main'], 'Fish Fry': ['seafood', 'starter'], 'Crab Masala': ['seafood', 'curry', 'main'],
  'Veg Thali (Coastal)': ['thali', 'meal', 'main'],
};
const VARIANT = / \((Regular|Large|Special|Combo)\)$/;

function vegType(v: unknown): VegType {
  const s = String(v).toLowerCase();
  return s === 'veg' ? 'veg' : s === 'egg' ? 'egg' : 'nonveg';
}

export class Catalog {
  restaurants = new Map<string, Restaurant>();
  dishes = new Map<string, Dish>();
  byRestaurant = new Map<string, Dish[]>();
  centroids: ReturnType<typeof cityCentroids>;
  cities: string[];
  quarantineLog: Array<{ restaurantId: string; name: string; text: string; reasons: string[] }> = [];

  constructor(dir = config.dataDir) {
    const rpath = join(dir, 'restaurants.json'), dpath = join(dir, 'dishes.json');
    if (!existsSync(rpath) || !existsSync(dpath)) throw new Error(`Dataset not found in ${dir} (need restaurants.json and dishes.json)`);
    const rs = JSON.parse(readFileSync(rpath, 'utf8')) as any[];
    const ds = JSON.parse(readFileSync(dpath, 'utf8')) as any[];

    for (const r of rs) {
      const { clean, quarantined } = sanitizeText(String(r.description ?? ''));
      for (const q of quarantined) this.quarantineLog.push({ restaurantId: r.id, name: r.name, text: q.text, reasons: q.reasons });
      this.restaurants.set(r.id, {
        id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
        description: clean, descriptionQuarantined: quarantined.length > 0, quarantined: quarantined.map((q) => q.text),
        lat: Number(r.lat), lng: Number(r.lng), rating: Number(r.rating),
        openHours: String(r.open_hours ?? ''), isOpen: r.is_open === true || r.is_open === 'True' || r.is_open === 'true',
        priceBand: Number(r.price_band ?? 2),
      });
    }
    for (const d of ds) {
      if (!this.restaurants.has(d.restaurant_id)) continue;
      const baseName = String(d.name).replace(VARIANT, '');
      const dish: Dish = {
        id: d.id, restaurantId: d.restaurant_id, name: d.name, baseName,
        vegType: vegType(d.veg_type), jain: d.jain_friendly === true || d.jain_friendly === 'True',
        spice: Number(d.spice_level), allergens: canonAllergens(d.allergens), price: Number(d.price),
        prepMin: Number(d.prep_minutes), rating: Number(d.rating), categories: CATEGORY[baseName] ?? [],
      };
      this.dishes.set(dish.id, dish);
      (this.byRestaurant.get(dish.restaurantId) ?? this.byRestaurant.set(dish.restaurantId, []).get(dish.restaurantId)!).push(dish);
    }
    this.centroids = cityCentroids([...this.restaurants.values()]);
    this.cities = [...new Set([...this.restaurants.values()].map((r) => r.city))].sort();
  }

  resolveCity(input: string): string | undefined {
    const s = input.trim().toLowerCase();
    const alias: Record<string, string> = { bangalore: 'bengaluru', bombay: 'mumbai', madras: 'chennai', poona: 'pune', 'new delhi': 'delhi', hyd: 'hyderabad', blr: 'bengaluru' };
    const c = alias[s] ?? s;
    return this.cities.find((x) => x.toLowerCase() === c);
  }
}

let singleton: Catalog | undefined;
export const catalog = () => (singleton ??= new Catalog());
export const resetCatalogForTests = (c?: Catalog) => { singleton = c; };
