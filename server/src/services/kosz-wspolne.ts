import { db } from "../db/db.js";

/* ── Cyfrowe kosze zwrotowe (Etap 3) ─────────────────────────────────────────
   Kosz zastępuje papierową kartkę wożoną z towarem. Cykl życia:

     biuro: przypina zwroty skanem kodu kosza (wymóg: dokumenty już zlecone,
            bo kosz wiąże się z korektą i MM — nie z „może kiedyś")
     biuro: zamyka kosz → SNAPSHOT pozycji (co fizycznie leży w środku)
     hala:  kolektor pokazuje zamknięte kosze; skan towaru wskazuje pozycję,
            skan regału ją odkłada — jak przy dostawach
     hala:  ZAKOŃCZ → JEDNO MM ZWROTY→MAG cofa bufor (kosz z aplikacji)

   POWRÓT Z BUFORA JEST JEDNYM DOKUMENTEM. Guard „adres przed
   sprzedawalnością" porządkuje zadania po kolumnie `tw_id`, a wielopozycyjne
   wypada spod niego. Niezmiennika pilnuje więc KOD: zadanie powstaje dopiero,
   gdy wszystkie adresy z kosza są już w Subiekcie (`zakolejkujPowrot`).

   Kosz Z DOKUMENTU MM z Subiekta kolejkuje powrót TAK SAMO, inaczej towar
   leżałby na półce niesprzedawalny. Różni je KIERUNEK: powrót kosza
   z dokumentu jest odwrotnością TEGO dokumentu (`kosz.mm_mag_z`), a nie trasą
   z konfiguracji. Karton nie przesuwa niczego, bo towar nie opuścił
   magazynu. */

export class BladKosza extends Error {
  constructor(
    public kod: number,
    msg: string
  ) {
    super(msg);
  }
}

export interface WierszKosza {
  id: number;
  kod: string;
  status: string;
  utworzono_at: string;
  utworzono_przez: string;
  zamknieto_at: string | null;
  zamknieto_przez: string | null;
  rozlozono_at: string | null;
  rozlozono_przez: string | null;
  /** Dokument MM, z którego kosz powstał; NULL = kosz złożony w aplikacji. */
  mm_dok_id: number | null;
  mm_numer: string | null;
  /** Magazyn, Z KTÓREGO dokument wysłał towar na regał — snapshot z importu. */
  mm_mag_z: number | null;
  /** Zadanie MM NA regał (MAG→ZWROTY) kosza z aplikacji; NULL = jeszcze nie zamówione. */
  mm_queue_id: number | null;
  /** Zadanie MM powrotnego (ZWROTY→MAG); NULL = jeszcze nie zamówione. */
  powrot_queue_id: number | null;
  /** 1 = powrót rozliczyło biuro poza aplikacją. */
  powrot_poza_aplikacja: number | null;
  /** `zwroty` albo `karton` — patrz `RODZAJ_KARTON`. */
  rodzaj: string;
  anulowano_at: string | null;
  anulowano_przez: string | null;
}

/**
 * Karton — kosz, do którego pakujący odkładają towar źle zebrany.
 *
 * Ten sam byt co kosz zwrotowy i celowo ta sama tabela: rozkładanie kartonu
 * jest co do znaku tym samym, co rozkładanie kosza (skan towaru, skan półki,
 * pominięcie, cofanie, ZAKOŃCZ). Różnice są dwie i obie pilnuje ta stała:
 * zawartość zbiera HALA zamiast biura, a po rozłożeniu NIE POWSTAJE żaden
 * dokument — towar nie opuścił magazynu, więc nie ma czego przesuwać.
 */
export const RODZAJ_KARTON = "karton";

/**
 * Odpad — koszyk oceniony „utylizacja", z własnym magazynem
 * docelowym (`services/koszyk-wspolny.ts`). Hala go NIE rozkłada; stała stoi
 * tu, bo to ten sam byt w tej samej tabeli, a lista kolektora musi umieć go
 * nazwać, żeby odsiać.
 */
export const RODZAJ_ODPAD = "odpad";

/** Kod z etykiety kosza — po trim/upper, żeby skan i wpis ręczny się spotkały. */
function normalizujKod(raw: string): string {
  const kod = raw.trim().toUpperCase();
  if (!kod) throw new BladKosza(400, "Zeskanuj albo wpisz kod kosza");
  return kod;
}

export function wierszKosza(id: number): WierszKosza {
  const k = db().prepare("SELECT * FROM kosz WHERE id = ?").get(id) as WierszKosza | undefined;
  if (!k) throw new BladKosza(404, `Kosz ${id} nie istnieje`);
  return k;
}

/**
 * Aktywny (nierozłożony) kosz o tym kodzie — kod wraca do obiegu po rozłożeniu.
 *
 * KARTONÓW ta funkcja nie widzi i to jest jej rola, nie przeoczenie. Szukają
 * po niej dwie rzeczy: biuro przypinające zwrot i kolektor skanujący etykietę
 * z kosza. Karton nie ma ani zwrotów, ani fizycznej etykiety — trafienie
 * w niego kodem znaczyłoby pomyłkę udającą sukces.
 */
export function koszPoKodzie(raw: string): WierszKosza | undefined {
  return db()
    .prepare("SELECT * FROM kosz WHERE kod = ? AND status <> 'rozlozony' AND rodzaj <> ?")
    .get(normalizujKod(raw), RODZAJ_KARTON) as WierszKosza | undefined;
}

/* ── Koszyk wirtualny ───────────────────────────────────────────────────────
   Agreguje towar ze zwrotów, a po zamknięciu wystawia MM. Hala rozkłada potem
   KOSZ Z TEGO DOKUMENTU, więc wirtualny nie może wisieć na kolektorze jako
   druga jednostka pracy na ten sam towar.

   Wirtualny to kosz z przedrostkiem `Z-` (nadaje go `kosze-zwrotow.ts`) i bez
   `mm_dok_id`. Sam przedrostek nie wystarcza: kod kosza z dokumentu to liczba
   z numeru MM, więc się z nim nie zderzy — ale warunek na dokumencie mówi
   wprost, o co chodzi.                                                        */

export const KOD_KOSZA_WIRTUALNEGO = /^Z-\d+$/i;

export function jestKoszemWirtualnym(k: { kod: string; mm_dok_id?: number | null }): boolean {
  return (k.mm_dok_id ?? null) === null && KOD_KOSZA_WIRTUALNEGO.test(String(k.kod ?? "").trim());
}

/**
 * Zdanie dla hali, która zeskanowała etykietę koszyka wirtualnego.
 *
 * Mówi, CO rozłożyć zamiast niego: numer MM, który przyjdzie importem. Gołe
 * „nie ma takiego kosza" kazałoby magazynierowi szukać usterki, a to jest
 * zwykła pomyłka etykiety.
 */
export function odmowaKoszaWirtualnego(raw: string): string {
  const kod = String(raw ?? "").trim().toUpperCase();
  const k = db().prepare(
    `SELECT q.status AS mm_status, q.sgt_doc_number AS mm_numer
       FROM kosz k LEFT JOIN sfera_queue q ON q.id = k.mm_queue_id
      WHERE k.kod = ? AND k.mm_dok_id IS NULL ORDER BY k.id DESC LIMIT 1`)
    .get(kod) as { mm_status: string | null; mm_numer: string | null } | undefined;
  const poczatek = `${kod} to koszyk wirtualny — nie rozkłada się go na hali.`;
  if (k?.mm_status === "done" && k.mm_numer) {
    const liczba = /(\d+)\s*\//.exec(k.mm_numer)?.[1] ?? k.mm_numer;
    return `${poczatek} Rozłóż kosz z dokumentu ${k.mm_numer}: wpisz ${liczba}.`;
  }
  return `${poczatek} Jego MM jeszcze nie weszło do Subiekta — rozłożysz kosz z tego dokumentu, gdy się pojawi.`;
}
