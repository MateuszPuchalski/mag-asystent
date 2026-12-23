import {
  zlecenieDlaRegalu, mag, OKNO_CZESCI_H, OKNO_POWTORKI_MIN, TOLERANCJA,
} from "./liczenie-wspolne.js";
import { db } from "../db/db.js";
import { getProductsByLocation, listLocations } from "./locations.js";

/* ── LICZENIE PRZY OKAZJI ───────────────────────────────────────────────────
   Magazynier i tak stoi przy półce, gdy odkłada albo pobiera towar. Jeśli
   ten towar czeka w cyklu, kolektor proponuje policzyć go od razu, na tym
   adresie. Cykl zapełnia się wtedy bez dodatkowego chodzenia.

   PRÓG PÓŁ ROKU, nie „każdy towar". Pytanie przy każdym odłożeniu nauczyłoby
   odruchowego „pomiń", a wtedy nie działałoby już nigdy. Pół roku daje cztery
   okazje w cyklu dwóch lat, a reszta przychodzi z listy dziennej.        */
export const PRZY_OKAZJI_DNI = 180;

export function przyOkazji(twId: number, lokalizacja: string | null, userId: number): { policz: boolean; powod: "zlecenie" | "cykl" | null } {
  if (zlecenieDlaRegalu(twId, userId) != null) return { policz: true, powod: "zlecenie" };
  const stan = db().prepare("SELECT stan FROM sgt_stan WHERE tw_id = ? AND mag_id = ?").get(twId, mag()) as { stan: number } | undefined;
  if (!stan || Number(stan.stan) === 0) return { policz: false, powod: null };
  /* Towar z rezerwacją bywa w trakcie kompletacji, a z dostawą częściowo
     jeszcze poza regałem. Liczba „przy okazji” dałaby wtedy pozorną różnicę
     i przeliczenie bez powodu. Cykl weźmie je przy liczeniu regału. */
  if (db().prepare("SELECT 1 FROM sgt_stan WHERE tw_id = ? AND mag_id = ? AND stan_rez > 0").get(twId, mag())
    || wDostawie(twId)) return { policz: false, powod: null };
  const kod = (lokalizacja ?? "").trim().toUpperCase();
  const granicaCzesci = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  if (kod && db().prepare("SELECT 1 FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND lokalizacja = ? AND at >= ?")
    .get(twId, mag(), kod, granicaCzesci)) return { policz: false, powod: null };
  const granica = new Date(Date.now() - PRZY_OKAZJI_DNI * 86_400_000).toISOString();
  const swieze = db().prepare("SELECT 1 FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? AND at >= ?").get(twId, mag(), granica);
  return swieze ? { policz: false, powod: null } : { policz: true, powod: "cykl" };
}

export interface PozycjaRegalu {
  twId: number;
  symbol: string;
  nazwa: string;
  ean: string | null;
  unit: string;
  /** Pozostałe adresy towaru: tyle jeszcze trzeba obejść, zanim będzie wynik. */
  inneAdresy: string[];
  /** Towar policzono tu niedawno (część z tego regału albo całe liczenie). */
  policzonoTu: boolean;
  /** Kiedy, ISO; kolektor mówi datę, gdy to nie dziś. `null` przy niepoliczonym. */
  policzonoAt: string | null;
  /** Serwer czeka na drugie liczenie tego towaru z tego regału. */
  przeliczTu: boolean;
  /** Część towaru czeka nierozłożona w otwartej dostawie. */
  wDostawie: boolean;
}

/**
 * Towary na regale, bez stanów: liczenie zostaje ślepe także w tym trybie.
 * Towar z zerowym stanem też tu stoi, bo regał liczy się cały. Towar na
 * półce przy zerze w Subiekcie to właśnie różnica, której cykl nie złapie.
 */
export function listaRegalu(kodRegalu: string): { kod: string; pozycje: PozycjaRegalu[] } {
  const kod = kodRegalu.trim().toUpperCase();
  if (!kod) throw new Error("Zeskanuj etykietę regału");
  const granica = new Date(Date.now() - OKNO_CZESCI_H * 3_600_000).toISOString();
  /* Policzony regał to policzony na dłużej niż jedną zmianę. Okno zmiany
     przy powrocie następnego dnia pokazywało cały regał jako do liczenia,
     a cykl ma dwa lata. Próg ten sam co „przy okazji”: towar świeży tam
     jest świeży i tu, a starszy wraca do kolejki regału. */
  const granicaSwiezych = new Date(Date.now() - PRZY_OKAZJI_DNI * 86_400_000).toISOString();
  const czescTu = db().prepare("SELECT MAX(at) AS at FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND lokalizacja = ? AND at >= ?");
  const caly = db().prepare("SELECT MAX(at) AS at FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? AND at >= ?");
  const policzono = (twId: number): string | null => {
    const a = (czescTu.get(twId, mag(), kod, granicaSwiezych) as { at: string | null }).at;
    const b = (caly.get(twId, mag(), granicaSwiezych) as { at: string | null }).at;
    return a && b ? (a > b ? a : b) : (a ?? b);
  };
  const jednostka = db().prepare("SELECT unit FROM sgt_towar WHERE tw_id = ?");
  /* Prośba o przeliczenie czeka, gdy otwarta część z tego regału poprzedza
     świeże porównanie z różnicą. Bez tej flagi powrót na regał pokazałby
     towar jako policzony i prośba przepadłaby po cichu. */
  const przeliczTu = db().prepare(
    `SELECT 1 FROM liczenie_czesc c JOIN liczenie_cykliczne l ON l.tw_id = c.tw_id AND l.mag_id = c.mag_id
     WHERE c.tw_id = ? AND c.mag_id = ? AND c.lokalizacja = ? AND c.liczenie_id IS NULL AND c.at >= ?
       AND l.at >= c.at AND l.at >= ? AND ABS(l.policzono - l.oczekiwano) >= ?
       AND l.id = (SELECT MAX(id) FROM liczenie_cykliczne WHERE tw_id = c.tw_id AND mag_id = c.mag_id)`);
  const granicaPowtorki = new Date(Date.now() - OKNO_POWTORKI_MIN * 60_000).toISOString();
  const rezerwacja = db().prepare("SELECT 1 FROM sgt_stan WHERE tw_id = ? AND mag_id = ? AND stan_rez > 0");
  /* Towar, który właśnie z tego regału schodzi, już tu nie stoi. */
  const pozycje = getProductsByLocation(kod).filter((p) => p.pendingHere !== "remove").map((p) => {
    const policzonoAt = policzono(Number(p.id));
    return {
    twId: Number(p.id),
    symbol: p.sym,
    nazwa: p.name,
    ean: p.ean || null,
    unit: (jednostka.get(p.id) as { unit: string } | undefined)?.unit ?? "szt.",
    inneAdresy: p.locs.map((l) => l.toUpperCase()).filter((l) => l !== kod),
    policzonoTu: policzonoAt != null,
    policzonoAt,
    przeliczTu: !!przeliczTu.get(p.id, mag(), kod, granica, granicaPowtorki, TOLERANCJA),
    // znacznik bez ilości, więc liczenie zostaje ślepe
    wDostawie: wDostawie(Number(p.id)),
  }; }).map((p) => (p.przeliczTu ? { ...p, policzonoTu: false } : p));
  /* Najpierw towary bez rezerwacji i bez dostawy: ich liczba porównuje się
     czysto. Z rezerwacją bywa w trakcie kompletacji, więc idzie na koniec.
     Sama kolejność niczego nie zdradza, kolektor nie dostaje flagi rezerwacji. */
  const pozniej = new Map(pozycje.map((p) => [p.twId, rezerwacja.get(p.twId, mag()) || p.wDostawie ? 1 : 0]));
  pozycje.sort((a, b) => pozniej.get(a.twId)! - pozniej.get(b.twId)!);
  return { kod, pozycje };
}

/* ── POKRYCIE PO REGAŁACH ────────────────────────────────────────────────────
   Hala liczy regałami, więc dziurę w cyklu widać jako regał, którego dawno
   nikt nie dotknął. Datą regału jest jego ostatnia część: kolektor nie
   liczy już inaczej. Regały z kartoteki bez żadnego liczenia idą pierwsze. */
export interface PokrycieRegalu {
  kod: string;
  /** Ostatnie liczenie tego regału; `null` = nigdy. */
  ostatnio: string | null;
}

export function pokrycieRegalow(): PokrycieRegalu[] {
  const ostatnie = new Map(
    (db().prepare("SELECT lokalizacja AS kod, MAX(at) AS at FROM liczenie_czesc WHERE mag_id = ? GROUP BY lokalizacja")
      .all(mag()) as Array<{ kod: string; at: string }>).map((r) => [r.kod.toUpperCase(), r.at]),
  );
  const kody = new Set(listLocations().map((k) => k.toUpperCase()));
  return [...kody].map((kod) => ({ kod, ostatnio: ostatnie.get(kod) ?? null }))
    .sort((a, b) => (a.ostatnio ?? "").localeCompare(b.ostatnio ?? "") || a.kod.localeCompare(b.kod, "pl"));
}

/* ── TOWARY PÓŁKI DLA BIURA ──────────────────────────────────────────────────
   Biuro klika półkę na mapie i widzi, co na niej stoi według kartoteki,
   ile hala tu ostatnio naliczyła i z jakim skutkiem. Sprawdza miejsce bez
   wychodzenia do hali. Biuro nie liczy, więc stan Subiekta może tu stać:
   ślepe liczenie dotyczy kolektora. Porównanie w `liczenie_cykliczne` jest
   dla całego towaru ze wszystkich miejsc, więc różnica stoi jako różnica
   towaru, nie tej półki. */
export interface TowarPolki {
  twId: number;
  symbol: string;
  nazwa: string;
  unit: string;
  /** Stan na MAG w Subiekcie teraz. */
  stanSgt: number;
  /** Ostatnia część z tej półki: ile hala tu naliczyła; `null` = nigdy. */
  tu: { ilosc: number; at: string; przez: string } | null;
  /** Ostatnie porównanie całego towaru; `null` = towar nigdy nie zamknięty liczeniem. */
  porownanie: { policzono: number; oczekiwano: number; at: string } | null;
}

export function towaryPolki(kodPolki: string): { kod: string; towary: TowarPolki[] } {
  const kod = kodPolki.trim().toUpperCase();
  if (!kod) throw new Error("Podaj kod półki");
  const jednostka = db().prepare("SELECT unit FROM sgt_towar WHERE tw_id = ?");
  const stan = db().prepare("SELECT stan FROM sgt_stan WHERE tw_id = ? AND mag_id = ?");
  const tu = db().prepare(
    `SELECT ilosc, at, przez FROM liczenie_czesc WHERE tw_id = ? AND mag_id = ? AND UPPER(lokalizacja) = ?
     ORDER BY at DESC, id DESC LIMIT 1`);
  const porownanie = db().prepare(
    "SELECT policzono, oczekiwano, at FROM liczenie_cykliczne WHERE tw_id = ? AND mag_id = ? ORDER BY id DESC LIMIT 1");
  /* Towar, który właśnie z tej półki schodzi, już tu nie stoi. */
  const towary = getProductsByLocation(kod).filter((p) => p.pendingHere !== "remove").map((p) => {
    const t = tu.get(p.id, mag(), kod) as { ilosc: number; at: string; przez: string } | undefined;
    const c = porownanie.get(p.id, mag()) as { policzono: number; oczekiwano: number; at: string } | undefined;
    return {
      twId: Number(p.id),
      symbol: p.sym,
      nazwa: p.name,
      unit: (jednostka.get(p.id) as { unit: string } | undefined)?.unit ?? "szt.",
      stanSgt: Number((stan.get(p.id, mag()) as { stan: number } | undefined)?.stan ?? 0),
      tu: t ? { ilosc: Number(t.ilosc), at: t.at, przez: t.przez } : null,
      porownanie: c ? { policzono: Number(c.policzono), oczekiwano: Number(c.oczekiwano), at: c.at } : null,
    };
  });
  return { kod, towary };
}

/**
 * Czy część towaru czeka w otwartej dostawie, nierozłożona. Te sztuki stoją
 * przy rampie albo w alejce, nie na regale, więc kolektor mówi, żeby ich
 * nie doliczać. Bez ilości: liczenie zostaje ślepe.
 */
export function wDostawie(twId: number): boolean {
  return !!db().prepare(
    `SELECT 1 FROM delivery_line l JOIN delivery d ON d.id = l.delivery_id
     WHERE l.tw_id = ? AND d.status = 'open' AND l.status NOT IN ('done', 'skipped') AND l.ilosc_odlozona < l.ilosc_dok`,
  ).get(twId);
}
