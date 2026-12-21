import type { DatabaseSync } from "node:sqlite";
import {
  urlDeklaracjiZalacznikaSprawy, urlWgraniaZalacznikaSprawy, zapytajAllegro,
} from "../adapters/allegro.http.js";
import { config } from "../config.js";
import { db } from "../db/db.js";
import { logEvent } from "./events.js";
import { BladReklamacji } from "./reklamacja-zapis.js";
import type { WgrajZalacznik } from "./allegro-wysylka.js";
import {
  sprawdzLiczbeZalacznikow, sprawdzPlik, zalacznikZWiersza, type ZalacznikDoWyslania,
} from "./zalaczniki-wysylki.js";

/* ── Załączniki WYCHODZĄCE w sprawie posprzedażowej ──────────────────────────
   Decyzja właściciela z 7 września brzmiała „sam tekst" i trzymała się cztery
   dni. Odwrócił ją 11 września, więc panel dosyła plik razem z odpowiedzią —
   przy reklamacji częściej niż przy pytaniu, bo rozmowa reklamacyjna bywa
   sporem o to, co dokładnie widać na zdjęciu.

   WZORZEC JEST ZE SKRZYNKI I ŚWIADOMIE GO POWTARZAMY, nie
   uogólniamy: plik idzie do Allegro OD RAZU (odmowa typu albo rozmiaru ma
   paść przy wybieraniu pliku, nie po napisaniu odpowiedzi), bajtów nie
   trzymamy u siebie ani chwili dłużej, a wiersz powstaje wyłącznie po udanym
   wgraniu. Wspólne są LICZBY i walidacja — importujemy je z tamtego modułu,
   żeby agent nie uczył się dwóch limitów dla dwóch ekranów tej samej pracy.

   CZEGO NIE DA SIĘ POWTÓRZYĆ, to droga do Allegro. To inny zasób i inny
   kształt ciała: `AttachmentDeclaration` z polem `fileName`, a nie
   `NewAttachmentDeclaration` z polem `filename`. Różnica jednej litery przy
   polu obowiązkowym.

   Cena tej decyzji jest jawna, ta sama co w skrzynce: plik dodany i nigdy
   niewysłany zostaje u Allegro jako deklaracja bez wiadomości. To śmieć po
   ICH stronie i nie ma końcówki, którą dałoby się go sprzątnąć.             */

export type ZalacznikSprawy = ZalacznikDoWyslania;

/**
 * Wgranie pliku do Allegro: deklaracja, potem bajty.
 *
 * ADRES WGRANIA BIERZE SIĘ Z NAGŁÓWKA `Location`, bo specyfikacja mówi to
 * wprost: „The URL is unique and one-time. As its format may change in time,
 * you should always use the address from the header. Do not compose the
 * address on your own".
 *
 * Złożenie adresu z identyfikatora zostaje jako DROGA AWARYJNA i zostawia
 * ślad w dzienniku. Bez niej brak jednego nagłówka zabijałby całą funkcję;
 * z nią — działa dalej, a my wiemy, że Allegro przestało go przysyłać.
 */
export const wgrajZalacznikSprawy: WgrajZalacznik = async (nazwa, typ, dane) => {
  const odp = await zapytajAllegro(urlDeklaracjiZalacznikaSprawy(config.allegro.apiUrl), {
    metoda: "POST",
    /* `fileName`, nie `filename` — patrz `urlDeklaracjiZalacznikaSprawy`. */
    body: { fileName: nazwa, size: dane.byteLength },
    zLokalizacja: true,
  }) as { dane?: { id?: unknown } | null; location?: string | null } | null;

  const id = odp?.dane?.id == null ? null : String(odp.dane.id);
  if (!id) throw new Error("Allegro nie oddało numeru deklaracji załącznika sprawy");

  const zNaglowka = odp?.location ?? null;
  if (!zNaglowka) {
    logEvent("reklamacja_zalacznik_bez_location", "system", null, { allegroId: id });
  }
  await zapytajAllegro(zNaglowka ?? urlWgraniaZalacznikaSprawy(config.allegro.apiUrl, id), {
    metoda: "PUT",
    plik: { dane, typ },
  });
  return { id };
};

/**
 * Pliki czekające na wysłanie przy TEJ sprawie.
 *
 * Nazwa rozróżnia strony, tak samo jak w skrzynce: `zalacznikiSprawy`
 * w `services/reklamacja-szczegol.ts` oddaje załączniki PRZYCHODZĄCE — te od klienta.
 * Dwie funkcje o jednej nazwie w tej samej rodzinie modułów byłyby pułapką na
 * następnego czytelnika, a podpowiedź edytora nie mówi, którą wybiera.
 */
export function zalacznikiDoWyslania(
  database: DatabaseSync, reklamacjaId: number,
): ZalacznikSprawy[] {
  return (database.prepare(`SELECT z.id, z.allegro_id, z.nazwa, z.typ, z.rozmiar, u.name AS dodal
    FROM reklamacja_zalacznik_wysylki z LEFT JOIN app_user u ON u.user_id = z.dodal_user_id
    WHERE z.reklamacja_id = ? ORDER BY z.id`).all(reklamacjaId) as Array<Record<string, unknown>>)
    .map(zalacznikZWiersza);
}

/**
 * Sprawa, do której idzie załącznik; brak reklamacji pod tym numerem to 404.
 *
 * Wiersz starej dyskusji, który został w tabeli, też jest „brakiem": tych
 * spraw panel nie prowadzi, więc nie wgrywa do nich plików do Allegro.
 */
function wymagajReklamacji(database: DatabaseSync, reklamacjaId: number): void {
  const r = database.prepare("SELECT 1 AS jest FROM reklamacja_klienta WHERE id = ? AND typ = 'CLAIM'")
    .get(reklamacjaId);
  if (!r) throw new BladReklamacji(`Sprawa ${reklamacjaId} nie istnieje`, 404);
}

export interface ZadanieZalacznikaSprawy {
  reklamacjaId: number;
  nazwa: string;
  typ: string;
  dane: Uint8Array;
  autor: { id: number; name: string };
  database?: DatabaseSync;
  wgraj?: WgrajZalacznik;
}

/**
 * Dodanie załącznika do odpowiedzi: walidacja, wgranie, zapis wiersza.
 *
 * Sieć stoi POZA zapisem i PO walidacji — ten sam układ co przy wysyłce.
 * Wiersz powstaje wyłącznie po udanym wgraniu: wiersz bez pliku po tamtej
 * stronie obiecywałby załącznik, którego wysyłka nie znajdzie.
 */
export async function dodajZalacznikSprawy(
  z: ZadanieZalacznikaSprawy,
): Promise<ZalacznikSprawy> {
  const database = z.database ?? db();
  const wgraj = z.wgraj ?? wgrajZalacznikSprawy;

  /* SPRAWA PRZED WSZYSTKIM: sprawa, której nie ma, nie ma prawa wgrać pliku
     do Allegro. */
  wymagajReklamacji(database, z.reklamacjaId);

  /* Przy sprawach schemat deklaracji nie podaje maksimum WCALE, więc próg
     Allegro jest tu tylko punktem odniesienia z sąsiedniej rodziny. */
  const nazwa = sprawdzPlik(z, "Centrum Wiadomości");
  const ile = database.prepare(
    "SELECT count(*) n FROM reklamacja_zalacznik_wysylki WHERE reklamacja_id=?")
    .get(z.reklamacjaId) as { n: number };
  sprawdzLiczbeZalacznikow(Number(ile.n));

  const { id: allegroId } = await wgraj(nazwa, z.typ, z.dane);

  const id = Number(database.prepare(`INSERT INTO reklamacja_zalacznik_wysylki
    (reklamacja_id, allegro_id, nazwa, typ, rozmiar, dodal_user_id)
    VALUES (?,?,?,?,?,?)`)
    .run(z.reklamacjaId, allegroId, nazwa, z.typ, z.dane.byteLength, z.autor.id).lastInsertRowid);

  /* Do dziennika idą NAZWA, TYP i ROZMIAR, nigdy bajty. Nazwa pliku bywa daną
     osobową i przyjmujemy to świadomie, tak samo jak przy załącznikach
     przychodzących. */
  logEvent("reklamacja_zalacznik_dodany",
    z.autor.name, null,
    { id: z.reklamacjaId, allegroId, nazwa, typ: z.typ, rozmiar: z.dane.byteLength },
    z.autor.id, database);

  return { id, allegroId, nazwa, typ: z.typ, rozmiar: z.dane.byteLength, dodal: z.autor.name };
}

/**
 * Zdjęcie załącznika z odpowiedzi.
 *
 * Kasuje WYŁĄCZNIE nasz wiersz. Deklaracji po stronie Allegro cofnąć się nie
 * da — nie ma takiej końcówki — więc plik zostaje tam nieużyty. Ekran nie ma
 * prawa obiecywać, że „usunięto go z Allegro".
 */
export function usunZalacznikSprawy(
  database: DatabaseSync, reklamacjaId: number, id: number,
  autor: { id: number; name: string },
): boolean {
  const w = database.prepare(
    "SELECT allegro_id, nazwa FROM reklamacja_zalacznik_wysylki WHERE id=? AND reklamacja_id=?")
    .get(id, reklamacjaId) as { allegro_id: string; nazwa: string } | undefined;
  if (!w) return false;
  wymagajReklamacji(database, reklamacjaId);
  database.prepare("DELETE FROM reklamacja_zalacznik_wysylki WHERE id=?").run(id);
  logEvent("reklamacja_zalacznik_zdjety",
    autor.name, null,
    { id: reklamacjaId, allegroId: w.allegro_id, nazwa: w.nazwa }, autor.id, database);
  return true;
}
