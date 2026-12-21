import type { Db } from "../db/db.js";

/* ── Paczka od klienta — odczyt i reguły sygnałów ────────────────────────────
   Osobny plik bez importów z `reklamacje.ts`, bo czytają go oba kierunki:
   szczegół i kolejka reklamacji oraz serwis zapisu paczki. Pętla importów
   przy stałej liczonej w chwili ładowania bywa pustym zbiorem
   (`statusy-spraw.ts`), więc wspólna część stoi tutaj, jak `dosylka-opis.ts`.

   TU NIE MA ZAPISU. Sygnały i dni bez numeru liczą się przy odczycie, bo
   otwarcie ekranu niczego nie mutuje (zasada „zero zapisu przy patrzeniu"). */

const DZIEN_MS = 86_400_000;

/** Dokąd klient odsyła towar. Serwis i producent to sprawdzenie poza nami. */
export const DOKAD = ["do_nas", "serwis", "producent"] as const;
export type Dokad = (typeof DOKAD)[number];

export const jestDokad = (v: unknown): v is Dokad =>
  typeof v === "string" && (DOKAD as readonly string[]).includes(v);

/**
 * Po ilu dniach bez numeru kolejka woła „klient nie nadał". ZAŁOŻENIE, nie
 * fakt: klient, który obiecał odesłać, nadaje zwykle w dzień albo dwa, a pięć
 * dni zostawia zapas na weekend. Sprawdzi to miara z dziennika.
 */
export const PROG_BEZ_NUMERU_DNI = 5;

/** Przewoźnik, o którego Allegro nie pyta — tracking go nie zna. */
export const PRZEWOZNIK_INNY = "OTHER";

/** Paczka klienta w szczególe reklamacji. */
export interface PaczkaKlienta {
  dokad: Dokad;
  uzgodnionoAt: string;
  /** Imię człowieka albo `automat`. */
  uzgodnil: string;
  /** Numer prowadzi do adresu nadawcy, więc wychodzi wyłącznie w szczególe sprawy. */
  waybill: string | null;
  /** `carrierId` z Allegro; `null` = numer jest, ale przewoźnika nie rozpoznano. */
  przewoznik: string | null;
  zrodlo: "wiadomosc" | "recznie" | null;
  status: string | null;
  dostarczonoAt: string | null;
  sprawdzonoAt: string | null;
  /** Pełne dni od uzgodnienia, gdy numeru nie ma i paczka nie doszła; inaczej `null`. */
  dniBezNumeru: number | null;
}

/** Pola paczki, z których liczą się sygnały kolejki. */
export interface RdzenPaczki {
  uzgodnionoAt: string;
  waybill: string | null;
  przewoznik: string | null;
  dostarczonoAt: string | null;
}

const tekst = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};

/**
 * Ile pełnych dni czeka uzgodniona paczka bez numeru. `null`, gdy numer jest
 * albo paczka już doszła — wtedy nie ma na co czekać. Zegar sprzedawcy
 * przestawiony w przód daje zero, nie liczbę ujemną.
 */
export function dniBezNumeru(p: RdzenPaczki, teraz: number): number | null {
  if (p.waybill !== null || p.dostarczonoAt !== null) return null;
  const t = Date.parse(p.uzgodnionoAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((teraz - t) / DZIEN_MS));
}

/**
 * Sygnały paczki: brak numeru po progu, numer bez przewoźnika i doręczenie
 * przed werdyktem. `rozstrzygnieta` podaje wołający, bo reguła rozstrzygnięcia
 * mieszka w `reklamacja-reguly.ts` i nie ma prawa stać w dwóch miejscach.
 */
export function sygnalyPaczki(
  p: RdzenPaczki | null, rozstrzygnieta: boolean, teraz: number,
): Array<"paczka_bez_numeru" | "paczka_bez_przewoznika" | "paczka_doreczona"> {
  if (!p) return [];
  const s: Array<"paczka_bez_numeru" | "paczka_bez_przewoznika" | "paczka_doreczona"> = [];
  const t = Date.parse(p.uzgodnionoAt);
  /* „Ponad pięć dni" liczy chwile, nie pełne dni: piąta doba bez numeru
     jeszcze nie woła, szósta już tak. */
  if (p.waybill === null && p.dostarczonoAt === null && Number.isFinite(t)
    && teraz - t > PROG_BEZ_NUMERU_DNI * DZIEN_MS) {
    s.push("paczka_bez_numeru");
  }
  if (p.waybill !== null && p.przewoznik === null) s.push("paczka_bez_przewoznika");
  /* Doręczona paczka przed werdyktem to praca: towar leży u nas, w serwisie
     albo u producenta i czeka na ocenę. Po werdykcie nie woła nikogo. */
  if (p.dostarczonoAt !== null && !rozstrzygnieta) s.push("paczka_doreczona");
  return s;
}

/**
 * Kolumny paczki do złączenia z wierszem reklamacji. Aliasy z przedrostkiem,
 * bo `r.*` niesie własne `wersja` i nazwy paczki by je przykryły.
 */
export const KOLUMNY_PACZKI = `pk.uzgodniono_at AS paczka_uzgodniono_at, pk.waybill AS paczka_waybill,
           pk.przewoznik AS paczka_przewoznik, pk.dostarczono_at AS paczka_dostarczono_at`;
export const ZLACZENIE_PACZKI = `
      LEFT JOIN reklamacja_paczka pk ON pk.reklamacja_id = r.id`;

/** Rdzeń paczki z wiersza złączonego `KOLUMNY_PACZKI`; `null` = paczki nie uzgodniono. */
export function rdzenPaczkiZWiersza(w: Record<string, unknown>): RdzenPaczki | null {
  const uzgodnionoAt = tekst(w.paczka_uzgodniono_at);
  if (!uzgodnionoAt) return null;
  return {
    uzgodnionoAt,
    waybill: tekst(w.paczka_waybill),
    przewoznik: tekst(w.paczka_przewoznik),
    dostarczonoAt: tekst(w.paczka_dostarczono_at),
  };
}

/** Paczka sprawy w kształcie szczegółu — czysty odczyt. */
export function paczkaReklamacji(database: Db, reklamacjaId: number, teraz: number): PaczkaKlienta | null {
  const w = database.prepare(`SELECT dokad, uzgodniono_at, uzgodnil, waybill, przewoznik, zrodlo, status,
      dostarczono_at, sprawdzono_at FROM reklamacja_paczka WHERE reklamacja_id = ?`)
    .get(reklamacjaId) as Record<string, unknown> | undefined;
  if (!w) return null;
  const rdzen: RdzenPaczki = {
    uzgodnionoAt: String(w.uzgodniono_at),
    waybill: tekst(w.waybill),
    przewoznik: tekst(w.przewoznik),
    dostarczonoAt: tekst(w.dostarczono_at),
  };
  return {
    dokad: String(w.dokad) as Dokad,
    uzgodnionoAt: rdzen.uzgodnionoAt,
    uzgodnil: String(w.uzgodnil),
    waybill: rdzen.waybill,
    przewoznik: rdzen.przewoznik,
    zrodlo: tekst(w.zrodlo) as "wiadomosc" | "recznie" | null,
    status: tekst(w.status),
    dostarczonoAt: rdzen.dostarczonoAt,
    sprawdzonoAt: tekst(w.sprawdzono_at),
    dniBezNumeru: dniBezNumeru(rdzen, teraz),
  };
}
