import { config } from "../config.js";
import type { Db } from "../db/db.js";
import type { SzczegolReklamacji } from "./reklamacja-szczegol.js";

/* ── Werdykt automatu w trybie cienia ────────────────────────────────────────
   Decyzja właściciela: obsługa klienta idzie w stronę „agent pierwszy,
   człowiek do wyjątków". Automat ma kiedyś sam UZNAWAĆ reklamacje w jasnych
   przypadkach, ale najpierw w cieniu. Liczy, co by orzekł, a werdykt dalej
   wysyła człowiek. Na żywo wchodzi dopiero po liczbach zgodności.

   REGUŁY, NIE MODEL. Każde kryterium to fakt, który już leży w bazie:
   pomyłka wysyłki, powód Allegro ze zdjęciem, kwota i historia towaru.
   Reguła jest tania, powtarzalna i daje się wytłumaczyć jednym zdaniem.

   AUTOMAT NIGDY NIE ODMAWIA. Odmowa zostaje przy człowieku, decyzją
   właściciela. Brak kryterium daje „do człowieka", nie „odrzuć".

   CZYSTY ODCZYT. Propozycja liczy się przy odczycie szczegółu i niczego nie
   zapisuje. Zamraża ją dopiero werdykt człowieka, w dzienniku
   (`reklamacja_werdykt_proba`), bo pomiar porównuje propozycję z chwili
   decyzji, a nie dzisiejszą. */

/** Wersja reguł. Pomiar porównuje wyłącznie propozycje jednej wersji. */
export const REGULY_WERSJA = "r1";

/** Powyżej tej kwoty decyduje człowiek, choćby kryterium pasowało. */
export const SUFIT_GROSZE = 300_00;
/** Do tej kwoty spór kosztuje więcej niż ustąpienie. */
export const NISKA_KWOTA_GROSZE = 50_00;
/** Tyle uznanych reklamacji tego towaru robi z usterki znaną wadę. */
export const ZNANA_WADA_UZNANYCH = 3;

/* ── PROGI USTAWIA WŁAŚCICIEL ────────────────────────────────────────────────
   Stałe wyżej to wartości domyślne. Obowiązujące idą z `wertis.env`
   (Ustawienia → Agent), bo próg jest decyzją o pieniądzach, nie kodem. */
export interface ProgiWerdyktu { sufitGrosze: number; niskaKwotaGrosze: number; znanaWadaUznanych: number }

export const progiZUstawien = (): ProgiWerdyktu => ({
  sufitGrosze: config.werdykt.sufitGroszy,
  niskaKwotaGrosze: config.werdykt.uznanieDoGroszy,
  znanaWadaUznanych: config.werdykt.znanaWadaUznanych,
});

/**
 * Wersja reguł razem z progami. Inny próg to inna reguła, więc pomiar
 * zgodności nie może mieszać propozycji sprzed zmiany i po niej. Przy
 * domyślnych progach wersja zostaje gołym `r1`, jak w starych wpisach.
 */
export function wersjaRegul(p: ProgiWerdyktu = progiZUstawien()): string {
  const domyslne = p.sufitGrosze === SUFIT_GROSZE && p.niskaKwotaGrosze === NISKA_KWOTA_GROSZE
    && p.znanaWadaUznanych === ZNANA_WADA_UZNANYCH;
  return domyslne ? REGULY_WERSJA
    : `${REGULY_WERSJA}:${p.niskaKwotaGrosze}/${p.sufitGrosze}/${p.znanaWadaUznanych}`;
}

export type Kryterium = "pomylka" | "transport" | "niska_kwota" | "znana_wada";

export const NAZWA_KRYTERIUM: Record<Kryterium, string> = {
  pomylka: "nasza pomyłka w wysyłce",
  transport: "szkoda w transporcie ze zdjęciem",
  niska_kwota: "niska kwota",
  znana_wada: "znana wada towaru",
};

export interface PropozycjaWerdyktu {
  /** `null` = do człowieka. Automat proponuje wyłącznie uznania. */
  werdykt: string | null;
  kryterium: Kryterium | null;
  /** Kwota przy częściowym zwrocie; przy innych werdyktach `null`. */
  kwotaGrosze: number | null;
  /** Jedno zdanie dla biura: dlaczego tak albo dlaczego człowiek. */
  powod: string;
  wersja: string;
}

/* Słowa, przy których sprawa idzie do człowieka bez względu na kwotę.
   Groźba sądu czy urzędu to rozmowa, której automat nie prowadzi. */
const GROZBY = /(^|[^\p{L}])(s[aą]d\p{L}*|uokik|rzeczni\p{L}*|prawni\p{L}*|adwokat\p{L}*|pozew|pozw\p{L}*|kancelari\p{L}*)/iu;

const UZNANIE_Z_OCZEKIWANIA: Record<string, string> = {
  REFUND: "ACCEPTED_REFUND",
  EXCHANGE: "ACCEPTED_EXCHANGE",
  REPAIR: "ACCEPTED_REPAIR",
  PARTIAL_REFUND: "ACCEPTED_PARTIAL_REFUND",
};

/* Powody Allegro mówiące o szkodzie w drodze. `reason.type` ma krótki słownik,
   a temat sprawy dłuższy; bierzemy oba, bo nie każda sprawa niesie oba pola. */
const TRANSPORT = new Set(["TRANSPORT", "PRODUCT_AND_PARCEL_DAMAGED_IN_TRANSIT"]);

/**
 * Czy klient pisze o sądzie, urzędzie albo prawniku. Wspólna dla werdyktu
 * i przypomnień automatu, bo taką rozmowę prowadzi wyłącznie człowiek.
 */
export function klientGrozi(s: Pick<SzczegolReklamacji, "reklamacja" | "czat">): boolean {
  const r = s.reklamacja;
  const slowaKlienta = [r.temat, r.opis, r.powodOpis,
    ...s.czat.filter((m) => m.autorRola === "BUYER").map((m) => m.tresc)]
    .filter(Boolean).join("\n");
  return GROZBY.test(slowaKlienta);
}

const czlowiekZ = (wersja: string) => (powod: string): PropozycjaWerdyktu =>
  ({ werdykt: null, kryterium: null, kwotaGrosze: null, powod, wersja });

/**
 * Co orzekłby automat. Czysta funkcja szczegółu i jednego faktu o pomyłce,
 * więc test sprawdza regułę bez bazy.
 */
export function propozycjaZFaktow(
  s: Pick<SzczegolReklamacji, "reklamacja" | "czat" | "zalaczniki" | "historia">,
  pomylka: boolean,
  progi: ProgiWerdyktu = progiZUstawien(),
): PropozycjaWerdyktu {
  const wersja = wersjaRegul(progi);
  const czlowiek = czlowiekZ(wersja);
  const r = s.reklamacja;
  if (klientGrozi(s)) return czlowiek("Klient pisze o sądzie, urzędzie albo prawniku.");

  const werdykt = r.oczekiwanie ? UZNANIE_Z_OCZEKIWANIA[r.oczekiwanie] : undefined;
  if (!werdykt) return czlowiek("Klient nie napisał, czego oczekuje.");
  const czesciowy = werdykt === "ACCEPTED_PARTIAL_REFUND";
  if (czesciowy && !(r.oczekiwanaKwotaGrosze && r.oczekiwanaKwotaGrosze > 0)) {
    return czlowiek("Częściowy zwrot bez kwoty od klienta.");
  }

  if (r.kwotaGrosze == null) return czlowiek("Nie znamy kwoty sprawy.");
  if (r.kwotaGrosze > progi.sufitGrosze) return czlowiek("Kwota powyżej progu automatu.");

  const kwota = r.kwotaGrosze;
  const kryterium = ((): Kryterium | null => {
    if (pomylka) return "pomylka";
    const zdjecie = s.zalaczniki.some((z) => z.podglad)
      || s.czat.some((m) => m.autorRola === "BUYER" && m.zalaczniki.some((z) => z.podglad));
    if (zdjecie && (TRANSPORT.has(r.powodTyp ?? "") || TRANSPORT.has(r.temat ?? ""))) return "transport";
    if (kwota <= progi.niskaKwotaGrosze) return "niska_kwota";
    const t = s.historia.towar;
    if (t && t.uznanych >= progi.znanaWadaUznanych && t.uznanych > t.odrzuconych) return "znana_wada";
    return null;
  })();
  if (!kryterium) return czlowiek("Żadne kryterium automatu nie pasuje.");

  return {
    werdykt, kryterium,
    kwotaGrosze: czesciowy ? r.oczekiwanaKwotaGrosze : null,
    powod: `Uznanie: ${NAZWA_KRYTERIUM[kryterium]}.`,
    wersja,
  };
}

/**
 * Czy biuro potwierdziło pomyłkę w tym zamówieniu. Wiersz bez „co dostał"
 * to zgłoszenie do uzupełnienia, a nie potwierdzenie.
 */
export function pomylkaPotwierdzona(database: Db, orderId: string | null): boolean {
  if (!orderId) return false;
  return database.prepare(`SELECT 1 FROM pomylka_wysylki
     WHERE zamowienie = ? AND co_dostal IS NOT NULL AND trim(co_dostal) <> '' LIMIT 1`)
    .get(orderId) !== undefined;
}

/* ── Pomiar zgodności ────────────────────────────────────────────────────────
   Z dziennika, nie z kopii: każdy werdykt człowieka niesie propozycję z chwili
   decyzji. Liczymy osobno każde kryterium i osobno „do człowieka", zawsze
   z liczbą przypadków, bo odsetek z trzech spraw nic nie mówi. */

export interface ZgodnoscKryterium {
  /** `null` = automat oddał sprawę człowiekowi. */
  kryterium: Kryterium | null;
  spraw: number;
  /** Człowiek wydał dokładnie ten werdykt. */
  zgodnych: number;
  /** Człowiek uznał, choć innym wariantem (np. wymiana zamiast zwrotu). */
  uznanychInaczej: number;
  /** Człowiek odrzucił. Przy kryterium to najważniejsza liczba. */
  odrzuconych: number;
}

interface ZapisProby {
  id?: number;
  werdykt?: string;
  automat?: { werdykt: string | null; kryterium: Kryterium | null; wersja?: string } | null;
}

export function zgodnoscAutomatu(database: Db, odIso: string): ZgodnoscKryterium[] {
  const obecna = wersjaRegul();
  const wiersze = database.prepare(`SELECT payload FROM events
     WHERE type = 'reklamacja_werdykt_proba' AND created_at >= ? ORDER BY id`)
    .all(odIso) as Array<{ payload: string | null }>;
  /* Ostatnia próba sprawy wygrywa: ponowienie po `send_failed` to ta sama decyzja. */
  const naSprawe = new Map<number, Required<ZapisProby>>();
  for (const w of wiersze) {
    let p: ZapisProby;
    try { p = JSON.parse(w.payload ?? "{}") as ZapisProby; } catch { continue; }
    if (!p.id || !p.werdykt || !p.automat || p.automat.wersja !== obecna) continue;
    naSprawe.set(p.id, p as Required<ZapisProby>);
  }
  const wynik = new Map<string, ZgodnoscKryterium>();
  for (const { werdykt, automat } of naSprawe.values()) {
    if (!automat) continue;
    const klucz = automat.kryterium ?? "";
    const k = wynik.get(klucz)
      ?? { kryterium: automat.kryterium, spraw: 0, zgodnych: 0, uznanychInaczej: 0, odrzuconych: 0 };
    k.spraw++;
    if (werdykt.startsWith("REJECTED")) k.odrzuconych++;
    else if (automat.werdykt === werdykt) k.zgodnych++;
    else k.uznanychInaczej++;
    wynik.set(klucz, k);
  }
  return [...wynik.values()].sort((a, b) => b.spraw - a.spraw);
}
