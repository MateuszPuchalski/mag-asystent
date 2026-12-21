import { dataLokalna } from "../ui";

export const dzisiaj = () => dataLokalna(new Date().toISOString());
export const biezacyMiesiac = () => dzisiaj().slice(0, 7);

/** Miesiąc obok „RRRR-MM" — o `krok` w przód albo w tył. */
export function przesunMiesiac(m: string, krok: number): string {
  const [r, mm] = m.split("-").map(Number);
  const d = new Date(r, mm - 1 + krok, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const PRAWIDLOWY_MIESIAC = /^\d{4}-(0[1-9]|1[0-2])$/;
