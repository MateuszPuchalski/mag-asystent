import { config } from "../config.js";
import { godzinaLokalna } from "../czas.js";
import { db } from "../db/db.js";
import { logEvent } from "./events.js";
import {
  NOC_DO,
  czytajStan,
  kopiaNocna,
  kopiaZalegla,
  rekoncyliacjaDzisiaj,
  wOknieNocnym,
  zapiszRekoncyliacje,
} from "./kopie-bazy.js";
import { reconcile, zapiszRaportRekoncyliacji } from "./reconcile.js";

/* ── Przebieg nocny: kopia bazy i rekoncyliacja ──────────────────────────────
   Obie czynności były wpisami w Harmonogramie zadań, które człowiek miał
   założyć po instalacji. Instalator kończył prośbą, a bramka etapu 4
   wdrożenia (`docs/wdrozenie.md`) stała na obu. Serwer chodzi przez całą
   noc, więc robi je sam i żadna instalacja nie zostaje bez nich.

   Dawny argument za osobnym procesem rekoncyliacji brzmiał: „cron go
   pilnuje, a awaria nie dotyka serwera". Pilnowania nie było, bo wpisu
   nikt nie zakładał. Rekoncyliacja tylko CZYTA, a jej wyjątek łapie tu
   parasol, więc serwera nie położy.

   Kopia i rekoncyliacja mają OSOBNE znaczniki doby. Kopia, która padła
   (pełny dysk), nie może zabrać ze sobą rekoncyliacji, i odwrotnie.

   Takt co godzinę, a nie o stałej porze: `uruchomTakt` daje rozrzut, a okno
   nocne ma cztery godziny. Serwer wstający o 3:30 dostanie kopię tej samej
   nocy, zamiast czekać do jutra.                                           */

export const TAKT_NOCNY_MS = 60 * 60 * 1000;

export interface WynikNocy {
  kopia: string | null;
  rozjazdow: number | null;
}

/**
 * Zaległa kopia doby. Woła ją `main()` PRZED otwarciem portu.
 *
 * Tylko przy `SGT_MODE=mssql`: dane demo nie mają czego chronić, a `--watch`
 * robiłby ich kopię przy pierwszym starcie każdego dnia.
 *
 * Rekoncyliacji tu nie ma, bo potrzebuje świeżego read-modelu. Nadrabia ją
 * `nadrobRekoncyliacje` po imporcie.
 *
 * Nie rzuca: kopia, która padła, nie ma prawa zatrzymać magazynu. Zdanie
 * o niej trafia do zdrowia, bo `kopiaZalegla` zapisuje błąd w stanie kopii.
 */
export function nadrobKopie(
  sgtMode: string = config.sgtMode,
  teraz: string = new Date().toISOString(),
): string | null {
  if (sgtMode !== "mssql") return null;
  try {
    const plik = kopiaZalegla(db(), config.kopie.katalog, teraz);
    if (plik) {
      console.log(`[kopie] zaległa kopia bazy przy starcie: ${plik}`);
      logEvent("kopia_bazy", "system", null,
        { plik, katalog: config.kopie.katalog, przyStarcie: true });
    }
    return plik;
  } catch (e) {
    console.error(`[kopie] zaległa kopia NIE POWSTAŁA: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

export function przebiegNocny(teraz: string = new Date().toISOString()): WynikNocy {
  const wynik: WynikNocy = { kopia: null, rozjazdow: null };
  if (!wOknieNocnym(teraz)) return wynik;

  try {
    wynik.kopia = kopiaNocna(db(), config.kopie.katalog, teraz);
    if (wynik.kopia) {
      console.log(`[noc] kopia bazy: ${wynik.kopia}`);
      logEvent("kopia_bazy", "system", null, { plik: wynik.kopia, katalog: config.kopie.katalog });
    }
  } catch (e) {
    console.error(`[noc] kopia bazy NIE POWSTAŁA: ${e instanceof Error ? e.message : e}`);
  }

  wynik.rozjazdow = rekoncyliacjaDoby("noc", null, teraz);
  return wynik;
}

/**
 * Zaległa rekoncyliacja doby. Woła ją każdy UDANY import z Subiekta.
 *
 * Po imporcie, nie przy starcie: rekoncyliacja porównuje zapisy z read-modelem,
 * a ten przed importem jest sprzed nocy. Dzięki temu nadrabia też maszyna,
 * która była uśpiona i obudziła się bez startu serwera.
 *
 * Dopiero po oknie nocnym. Wcześniej pierwszy import po północy zabierałby
 * robotę nocnemu przebiegowi na maszynie, która chodzi całą dobę.
 *
 * Tylko czyta Subiekta i własną bazę. Rozjazdów nie naprawia, a jej awaria
 * nie ma prawa udawać awarii importu, więc nie rzuca.
 */
export function nadrobRekoncyliacje(
  daneZ: string,
  sgtMode: string = config.sgtMode,
  teraz: string = new Date().toISOString(),
): number | null {
  if (sgtMode !== "mssql" || godzinaLokalna(teraz) < NOC_DO) return null;
  return rekoncyliacjaDoby("dzien", daneZ, teraz);
}

/** Rekoncyliacja raz na dobę lokalną. `null` = dziś już była albo padła. */
function rekoncyliacjaDoby(
  etykieta: "noc" | "dzien", daneZ: string | null, teraz: string,
): number | null {
  if (rekoncyliacjaDzisiaj(czytajStan(), teraz)) return null;
  try {
    const r = reconcile(daneZ);
    const plik = zapiszRaportRekoncyliacji(r);
    zapiszRekoncyliacje(r.rozjazdy.length, plik, config.kopie.katalog, teraz);
    /* Wpis w dzienniku także przy zerze: „rekoncyliacja przeszła czysto"
       to odpowiedź, a nie jej brak. Jeden wiersz na dobę. */
    logEvent("rekoncyliacja", "system", null, { rozjazdow: r.rozjazdy.length, plik });
    if (plik) console.warn(`[${etykieta}] rekoncyliacja: ${r.rozjazdy.length} rozjazdów → ${plik}`);
    return r.rozjazdy.length;
  } catch (e) {
    console.error(`[${etykieta}] rekoncyliacja nieudana: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}
