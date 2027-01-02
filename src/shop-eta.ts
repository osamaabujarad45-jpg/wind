/** Device-only shop delivery estimate. No location is sent to the server for this calculation. */
export type ShopEtaInput = { prepMinutes: number; busyExtraMinutes?: number; crowKm?: number | null };
export type ShopEta = { low: number; high: number };

export const roundUp5 = (minutes: number) => Math.ceil(Math.max(0, minutes) / 5) * 5;

export function shopEta(input: ShopEtaInput): ShopEta {
  const prep = Math.max(0, Number(input.prepMinutes) || 0) + Math.max(0, Number(input.busyExtraMinutes) || 0);
  const drive = input.crowKm == null || !Number.isFinite(input.crowKm)
    ? 0
    : Math.ceil(Math.max(0, input.crowKm) * 1.35 / 22 * 60);
  const low = roundUp5(prep + drive);
  return { low, high: low + 10 };
}

export const calculateShopEta = shopEta;
