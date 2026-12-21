import type { DatabaseSync } from "node:sqlite";
import type { KandydatZamowienia } from "./zamowienia-kandydaci.js";

/* ── Zamówienie rozmowy według automatu, w trybie cienia ────────────────────
   Pytanie pod ofertą nie niesie numeru zamówienia, więc rozmowę z zakupem
   wiąże dziś człowiek kliknięciem. Kierunek właściciela to „agent pierwszy,
   człowiek do wyjątków", a powiązanie bywa jednoznaczne. Automat liczy więc,
   z czym by związał, i pokazuje to obok listy kandydatów.

   TYLKO JEDNOZNACZNE. Klient z kilkoma zakupami to pytanie „o którą
   paczkę", a cicha pomyłka otwiera agentowi cudze pozycje i kwoty. Dlatego
   dwie reguły i obie wymagają, żeby kandydat był jeden:
   - jedyny zakup z ofertą, pod którą klient pisze,
   - jedyny zakup w ogóle, i to świeży.
   Świeżość chroni przed pytaniem przed zakupem. Klient, który kupił u nas
   rok temu i pyta o nowy towar, nie pyta o tamtą paczkę.

   CZYSTY ODCZYT. Propozycja liczy się przy otwarciu rozmowy i niczego nie
   zapisuje. Zamraża ją dopiero wskazanie człowieka, w dzienniku
   (`rozmowa_zamowienie_wskazane`), bo pomiar porównuje propozycję z chwili
   decyzji. Na żywo automat zwiąże sam dopiero po liczbach zgodności. */

/** Wersja reguł. Pomiar porównuje wyłącznie propozycje jednej wersji. */
export const WIAZANIE_WERSJA = "w1";

/** Zakup starszy niż tyle dni nie jest „tą paczką" bez oferty w rozmowie. */
export const SWIEZY_ZAKUP_DNI = 60;

export type PowodWiazania = "ta_oferta" | "jedyny_zakup";

export const NAZWA_POWODU: Record<PowodWiazania, string> = {
  ta_oferta: "jedyny zakup z ofertą z rozmowy",
  jedyny_zakup: "jedyny świeży zakup klienta",
};

export interface PropozycjaWiazania {
  wersja: string;
  externalId: string;
  powod: PowodWiazania;
}

/**
 * Z czym automat związałby rozmowę. `null`, gdy wybór nie jest jednoznaczny.
 *
 * Reguła z ofertą idzie pierwsza, bo oferta z rozmowy to najmocniejsza
 * przesłanka, jaką mamy. Starszy zakup z tą ofertą wciąż jest tą paczką.
 */
export function propozycjaWiazania(
  kandydaci: KandydatZamowienia[], teraz: number,
): PropozycjaWiazania | null {
  const zOferta = kandydaci.filter((k) => k.maTeOferte);
  if (zOferta.length === 1) {
    return { wersja: WIAZANIE_WERSJA, externalId: zOferta[0].externalId, powod: "ta_oferta" };
  }
  /* Dwa zakupy z tą samą ofertą to dwie paczki tego samego towaru.
     Który z nich, wie tylko klient albo człowiek. */
  if (zOferta.length > 1 || kandydaci.length !== 1) return null;
  const jedyny = kandydaci[0];
  const kupiono = jedyny.kupionoAt ? Date.parse(jedyny.kupionoAt) : NaN;
  if (!Number.isFinite(kupiono)) return null;
  if (teraz - kupiono > SWIEZY_ZAKUP_DNI * 86_400_000) return null;
  return { wersja: WIAZANIE_WERSJA, externalId: jedyny.externalId, powod: "jedyny_zakup" };
}

export interface ZgodnoscWiazan {
  /** Wskazań człowieka, przy których automat miał propozycję. */
  zPropozycja: number;
  zgodnych: number;
  innych: number;
  /** Wskazań, przy których automat milczał. To praca, której nie przejmie. */
  bezPropozycji: number;
  naPowod: Array<{ powod: PowodWiazania; wskazan: number; zgodnych: number }>;
}

interface ZapisWskazania {
  conversationId?: number;
  externalId?: string;
  automat?: PropozycjaWiazania | null;
}

/**
 * Zgodność automatu z wiązaniem człowieka, z dziennika od `odIso`.
 *
 * Ostatnie wskazanie rozmowy wygrywa, bo poprawka człowieka to jego
 * ostateczna decyzja. Wpis bez pola `automat` pochodzi sprzed pomiaru
 * i się nie liczy. Wpis z `automat: null` liczy się jako milczenie.
 */
export function zgodnoscWiazan(database: DatabaseSync, odIso: string): ZgodnoscWiazan {
  const wiersze = database.prepare(`SELECT payload FROM events
     WHERE type = 'rozmowa_zamowienie_wskazane' AND created_at >= ? ORDER BY id`)
    .all(odIso) as Array<{ payload: string | null }>;
  const naRozmowe = new Map<number, ZapisWskazania>();
  for (const w of wiersze) {
    let p: ZapisWskazania;
    try { p = JSON.parse(w.payload ?? "{}") as ZapisWskazania; } catch { continue; }
    if (!p.conversationId || !p.externalId || !("automat" in p)) continue;
    if (p.automat && p.automat.wersja !== WIAZANIE_WERSJA) continue;
    naRozmowe.set(p.conversationId, p);
  }
  const wynik: ZgodnoscWiazan = { zPropozycja: 0, zgodnych: 0, innych: 0, bezPropozycji: 0, naPowod: [] };
  const powody = new Map<PowodWiazania, { powod: PowodWiazania; wskazan: number; zgodnych: number }>();
  for (const { externalId, automat } of naRozmowe.values()) {
    if (!automat) { wynik.bezPropozycji++; continue; }
    wynik.zPropozycja++;
    const r = powody.get(automat.powod) ?? { powod: automat.powod, wskazan: 0, zgodnych: 0 };
    r.wskazan++;
    if (automat.externalId === externalId) { wynik.zgodnych++; r.zgodnych++; } else wynik.innych++;
    powody.set(automat.powod, r);
  }
  wynik.naPowod = [...powody.values()].sort((a, b) => b.wskazan - a.wskazan);
  return wynik;
}
