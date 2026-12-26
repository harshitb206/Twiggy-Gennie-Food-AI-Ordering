export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Sanitised: sentences that look like instructions to an AI are removed. */
  description: string;
  /** True when the raw description contained something we quarantined. */
  descriptionQuarantined: boolean;
  quarantined: string[];
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  baseName: string;
  vegType: VegType;
  jain: boolean;
  spice: number;
  allergens: string[]; // canonical
  price: number;
  prepMin: number;
  rating: number;
  categories: string[];
}

export interface Profile {
  diet: Diet;
  allergens: string[]; // canonical
  city: string;
  budgetInr: number;
  lat: number;
  lng: number;
  address?: string | null;
}
