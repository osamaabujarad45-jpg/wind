// Use SVG-derived objects in lists and Wind 4's pre-rendered models for large service choices.
// They mark a service line, a kind of shop, an item without its own photo, or a finished moment; they never carry a fact alone,
// so they are hidden from screen readers and the words beside them stay visible.
import { Image, type ImageStyle, type StyleProp } from 'react-native';

export const artSources = {
  car: require('../assets/art/car.webp'),
  van: require('../assets/art/van.webp'),
  truck: require('../assets/art/truck.webp'),
  parcel: require('../assets/art/parcel.webp'),
  bag: require('../assets/art/bag.webp'),
  scooter: require('../assets/art/scooter.webp'),
  burger: require('../assets/art/burger.webp'),
  shawarma: require('../assets/art/shawarma.webp'),
  bread: require('../assets/art/bread.webp'),
  cake: require('../assets/art/cake.webp'),
  coffee: require('../assets/art/coffee.webp'),
  basket: require('../assets/art/basket.webp'),
  produce: require('../assets/art/produce.webp'),
  meat: require('../assets/art/meat.webp'),
  phone: require('../assets/art/phone.webp'),
  shirt: require('../assets/art/shirt.webp'),
  lamp: require('../assets/art/lamp.webp'),
  flowers: require('../assets/art/flowers.webp'),
  books: require('../assets/art/books.webp'),
  bottle: require('../assets/art/bottle.webp'),
  pita: require('../assets/art/pita.webp'),
  kaak: require('../assets/art/kaak.webp'),
  manakish: require('../assets/art/manakish.webp'),
  pizza: require('../assets/art/pizza.webp'),
  fries: require('../assets/art/fries.webp'),
  juice: require('../assets/art/juice.webp'),
  water: require('../assets/art/water.webp'),
  milk: require('../assets/art/milk.webp'),
  cheese: require('../assets/art/cheese.webp'),
  eggs: require('../assets/art/eggs.webp'),
  tomato: require('../assets/art/tomato.webp'),
  banana: require('../assets/art/banana.webp'),
  apple: require('../assets/art/apple.webp'),
  potato: require('../assets/art/potato.webp'),
  rice: require('../assets/art/rice.webp'),
  oil: require('../assets/art/oil.webp'),
  chicken: require('../assets/art/chicken.webp'),
  knafeh: require('../assets/art/knafeh.webp'),
  cookie: require('../assets/art/cookie.webp'),
  chocolate: require('../assets/art/chocolate.webp'),
  headphones: require('../assets/art/headphones.webp'),
  shoes: require('../assets/art/shoes.webp'),
  store: require('../assets/art/store.webp'),
  pin: require('../assets/art/pin.webp'),
  wallet: require('../assets/art/wallet.webp'),
  cash: require('../assets/art/cash.webp'),
  shield: require('../assets/art/shield.webp'),
  clock: require('../assets/art/clock.webp'),
  gift: require('../assets/art/gift.webp'),
  key: require('../assets/art/key.webp'),
} as const;
export type ArtName = keyof typeof artSources;
export const isArt = (name: string): name is ArtName => Object.hasOwn(artSources, name);

const serviceSources = {
  car: require('../assets/art/service/car.webp'),
  parcel: require('../assets/art/service/parcel.webp'),
  bag: require('../assets/art/service/bag.webp'),
} as const;
export type ServiceArtName = keyof typeof serviceSources;
export const isServiceArt = (name: ArtName): name is ServiceArtName => Object.hasOwn(serviceSources, name);

/** The few objects that stand big on a screen, at 480 px. */
export const heroSources = {
  car: require('../assets/art/hero/car.webp'),
  parcel: require('../assets/art/hero/parcel.webp'),
  bag: require('../assets/art/hero/bag.webp'),
  store: require('../assets/art/hero/store.webp'),
  pin: require('../assets/art/hero/pin.webp'),
  gift: require('../assets/art/hero/gift.webp'),
  cash: require('../assets/art/hero/cash.webp'),
  shield: require('../assets/art/hero/shield.webp'),
  scooter: require('../assets/art/hero/scooter.webp'),
  basket: require('../assets/art/hero/basket.webp'),
} as const;
export type HeroName = keyof typeof heroSources;

// Vehicles are drawn facing right; in Arabic the road runs the other way.
const facing = new Set<string>(['car', 'van', 'truck', 'scooter']);

/** A square object. `size` is the drawn box in dp; the files are 256 px, so stay at 96 dp or below on dense phones and pass
 *  `hero` above that. `rtl` turns a vehicle to face the way the page reads. */
type ArtProps = { size: number; style?: StyleProp<ImageStyle>; rtl?: boolean } & (
  | { name: ArtName; hero?: false; service?: false }
  | { name: HeroName; hero: true; service?: false }
  | { name: ServiceArtName; hero?: false; service: boolean }
);

export function Art({ name, size, style, rtl, hero, service }: ArtProps) {
  const source = hero ? heroSources[name] : service ? serviceSources[name] : artSources[name];
  return <Image source={source} resizeMode="contain" accessible={false} alt="" aria-hidden importantForAccessibility="no-hide-descendants"
    fadeDuration={0} style={[{ width: size, height: size }, rtl && facing.has(name) && { transform: [{ scaleX: -1 }] }, style]} />;
}
