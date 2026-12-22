import type { SubiektAdapter } from "../adapters/subiekt.js";
import type { PimKarta, PimMaszyna, PimPasowanie, ZrodloPim } from "../adapters/pim.http.js";
import { buildProductCard } from "./stock.js";
import { zloz, zwin } from "../tekst.js";

/* ── Co PIM mówi modelowi ───────────────────────────────────────────────────
   Ten plik zamienia odpowiedź PIM-a na zdania. Czyta je szkic (fakt o towarze
   z rozmowy) i narzędzia Copilota, więc werdykt o pasowaniu brzmi w obu
   miejscach tak samo.

   WERDYKT SŁOWEM, NIE POLEM. Model, który dostałby `confidence=unverified`,
   sam decydowałby, co to znaczy dla klienta. Tu decyduje kod: „pasuje” pada
   tylko tam, gdzie PIM pozwala pokazać to w sklepie i źródła się nie kłócą.

   BRAK MASZYNY NA LIŚCIE TO NIE „NIE PASUJE”. PIM zna część dopasowań,
   a zwrot po fałszywym „nie” kosztuje sprzedaż, więc mówimy o tym wprost.

   Bez źródeł i cytatów PIM-a: to notatki zespołu, nie treść dla klienta.   */

export function werdykt(p: PimPasowanie): string {
  if (p.conflict || p.flagged) return "NIEROZSTRZYGNIĘTE, źródła się kłócą; nie potwierdzaj klientowi";
  if (p.outcome === "no") return "NIE PASUJE";
  if (!p.safe_to_show) return "NIESPRAWDZONE; nie potwierdzaj klientowi";
  const slowo = p.confidence === "verified" ? "PASUJE (sprawdzone)" : "PRAWDOPODOBNIE PASUJE";
  const warunek = p.outcome === "fits_if" ? `, pod warunkiem: ${p.condition ?? "warunku nie zapisano"}` : "";
  const tabliczka = p.needs_identifier ? "; sama nazwa maszyny nie wystarcza, potrzebny numer z tabliczki" : "";
  return slowo + warunek + tabliczka;
}

const slowa = (t: string): string[] => zloz(t).match(/[a-z0-9]+/g) ?? [];

/**
 * Czy tekst wymienia tę maszynę. „MS 250”, „MS250” i „ms-250” to jeden zapis,
 * a „FS 250” inny, więc liczba liczy się razem z literami przed nią. Pierwsze
 * słowo etykiety to marka i jej klient często nie pisze.
 */
export function maszynaWTekscie(etykieta: string, tekst: string): boolean {
  const t = slowa(tekst);
  const zapisy = new Set([...t, ...t.slice(1).map((s, i) => t[i]! + s)]);
  /* Nawias w etykiecie to wariant albo lata („od 2019”), których klient nie pisze. */
  const e = slowa(etykieta.replace(/\([^)]*\)/g, " "));
  const liczby = e.flatMap((s, i) => {
    if (!/\d/.test(s)) return [];
    const przed = e[i - 1];
    return [i > 1 && przed && /^[a-z]+$/.test(przed) ? przed + s : s];
  });
  return liczby.length > 0 && liczby.every((l) => zapisy.has(l));
}

const liczba = (n: number) => String(n).replace(".", ",");

function opisKarty(k: PimKarta): string[] {
  const linie: string[] = [];
  const parametry = k.attributes
    .filter((a) => a.confidence !== "rejected" && (a.value_num !== null || a.value_text))
    .map((a) => `${a.label}: ${a.value_num !== null ? liczba(a.value_num) : a.value_text}${a.unit ? ` ${a.unit}` : ""}`
      + (a.confidence === "unverified" ? " (niesprawdzone)" : ""));
  if (parametry.length) linie.push(`parametry: ${parametry.join("; ")}`);
  const numery = k.oem_numbers.filter((o) => o.confidence !== "rejected").slice(0, 20)
    .map((o) => `${o.manufacturer} ${o.number}`
      + (o.kit_part ? ` (część w zestawie: ${o.kit_part})` : "")
      + (o.confidence === "unverified" ? " (niesprawdzone)" : ""));
  if (numery.length) linie.push(`numery OEM: ${numery.join("; ")}`);
  if (k.interchange_skus.length) {
    linie.push(`ta sama część pod innymi naszymi symbolami: ${k.interchange_skus.slice(0, 10).join(", ")}`);
  }
  return linie;
}

/** Ile maszyn wymieniamy z każdej grupy. Reszta to liczba, nie lista. */
const MASZYN = 25;

function opisPasowan(pasowania: PimPasowanie[], tekst: string): string[] {
  const znane = pasowania.filter((p) => p.machine);
  const wskazane = znane.filter((p) => maszynaWTekscie(p.machine!, tekst));
  const reszta = znane.filter((p) => !wskazane.includes(p));
  const linie: string[] = [];
  if (wskazane.length) {
    linie.push("maszyny o numerze, który pada w zapytaniu: "
      + wskazane.slice(0, MASZYN).map((p) => `${p.machine}: ${werdykt(p)}`).join("; "));
  }
  /* Grupujemy po werdykcie, bo powtórzony przy każdej maszynie zjadłby sufit. */
  const grupy = new Map<string, string[]>();
  for (const p of reszta) grupy.set(werdykt(p), [...(grupy.get(werdykt(p)) ?? []), p.machine!]);
  for (const [w, maszyny] of grupy) {
    /* Niesprawdzone poza pytaną maszyną to szum: klientowi i tak nic z nich nie wolno powiedzieć. */
    if (w.startsWith("NIESPRAWDZONE") || w.startsWith("NIEROZSTRZYGNIĘTE")) continue;
    linie.push(`${w}: ${maszyny.slice(0, MASZYN).join(", ")}`
      + (maszyny.length > MASZYN ? ` i ${maszyny.length - MASZYN} innych` : ""));
  }
  linie.push(znane.length
    ? "maszyna spoza tej listy: PIM nie wie, czy pasuje"
    : "dopasowań do maszyn PIM nie ma, co nie znaczy, że część nie pasuje");
  return linie;
}

/** Zdania o kartotece albo `null`, gdy PIM jej nie zna. `tekst` wskazuje maszyny, o które chodzi. */
export async function opisTowaruPim(pim: ZrodloPim, symbol: string, tekst: string): Promise<string[] | null> {
  const k = await pim.karta(symbol);
  if (!k) return null;
  return [...opisKarty(k), ...opisPasowan(await pim.pasowania(k.id), tekst)];
}

/** `SYMBOL | model` albo `model | część`: jedno pole, bo narzędzia mają jeden argument. */
function podziel(q: string): [string, string] {
  const i = q.indexOf("|");
  return i < 0 ? [q.trim(), ""] : [q.slice(0, i).trim(), q.slice(i + 1).trim()];
}

export async function pimTowar(pim: ZrodloPim, zapytanie: string): Promise<string[]> {
  const [symbol, maszyna] = podziel(zapytanie);
  const opis = await opisTowaruPim(pim, symbol, maszyna);
  if (!opis) return [`PIM nie zna kartoteki o symbolu „${symbol}”. To nie znaczy, że część nie pasuje.`];
  return [`Baza PIM o kartotece ${symbol}:`, ...opis];
}

const CZESCI = 12;
const MASZYN_NARAZ = 2;

/** Rdzeń słowa: „łańcuchy” ma trafić w „Łańcuch”, a „noże” w „Nóż”. */
const rdzen = (s: string) => (s.length > 5 ? s.slice(0, -2) : s.length > 3 ? s.replace(/[aeiouy]$/, "") : s);

export async function pimMaszyna(pim: ZrodloPim, subiekt: SubiektAdapter, zapytanie: string): Promise<string[]> {
  const [model, czesc] = podziel(zapytanie);
  let { maszyny, razem } = await pim.maszyny(model);
  if (!maszyny.length) {
    /* PIM szuka po słowach, a klient skleja: „MS250” stoi tam jako „MS 250”. */
    const rozbity = model.replace(/([a-z])(\d)/gi, "$1 $2");
    if (rozbity !== model) ({ maszyny, razem } = await pim.maszyny(rozbity));
  }
  if (!maszyny.length) return [`PIM nie zna maszyny „${model}”. To nie znaczy, że nie mamy do niej części.`];
  const dokladne = maszyny.filter((m) => maszynaWTekscie(m.label, model));
  const wybrane: PimMaszyna[] = dokladne.length ? dokladne : maszyny;
  if (wybrane.length > MASZYN_NARAZ) {
    return [`Do „${model}” pasuje kilka maszyn w PIM-ie (${dokladne.length || razem}). Zapytaj o jedną pełną nazwą: `
      + wybrane.slice(0, 20).map((m) => m.label).join("; ")];
  }
  const linie: string[] = [];
  for (const m of wybrane) linie.push(...await czesciMaszyny(pim, subiekt, m, czesc));
  return linie;
}

async function czesciMaszyny(
  pim: ZrodloPim, subiekt: SubiektAdapter, m: PimMaszyna, czesc: string,
): Promise<string[]> {
  /* Tylko to, co wolno powiedzieć klientowi: lista ma podsunąć towar do sprzedania. */
  const dobre = (await pim.czesciMaszyny(m.id))
    .filter((p) => p.product_active && p.safe_to_show && !p.conflict && p.outcome !== "no")
    .sort((a, b) => Number(b.confidence === "verified") - Number(a.confidence === "verified"));
  /* Nazwa i stan z NASZEJ kartoteki: PIM odświeża się nocą, a stan zmienia się w dzień. */
  const kartoteki = new Map(subiekt.getProductsBySymbols(dobre.map((p) => p.sku)).map((k) => [zwin(k.sym), k]));
  const rdzenie = slowa(czesc).map(rdzen);
  const wszystkie = dobre.flatMap((p) => {
    const k = kartoteki.get(zwin(p.sku));
    return k ? [{ p, k }] : [];
  });
  if (!wszystkie.length) return [`${m.label}: PIM nie wskazuje naszych części. To nie znaczy, że ich nie mamy.`];
  const poRodzaju = wszystkie.filter(({ k }) => rdzenie.every((r) => zloz(k.name).includes(r)));
  /* Klient nazywa część inaczej niż kartoteka („karburator”), więc pusty filtr
     pokazuje resztę listy zamiast udawać, że części nie ma. */
  const trafione = poRodzaju.length ? poRodzaju : wszystkie;
  const co = czesc && poRodzaju.length ? ` „${czesc}”` : "";
  return [
    ...(poRodzaju.length ? [] : [`Żadna nazwa nie zawiera „${czesc}”, więc niżej są inne części tej maszyny.`]),
    `Nasze części${co} do ${m.label} (${m.machine_type}) według PIM:`,
    ...trafione.slice(0, CZESCI).map(({ p, k }) => {
      const mag = buildProductCard(subiekt, k.id)?.mag.avail ?? 0;
      return `${k.sym} — ${k.name} — ${werdykt(p)} — ${mag > 0 ? "dostępne dziś" : "dziś brak na stanie"}`;
    }),
    ...(trafione.length > CZESCI
      ? [`i ${trafione.length - CZESCI} innych; dopisz po kresce rodzaj części, żeby zawęzić`] : []),
  ];
}
