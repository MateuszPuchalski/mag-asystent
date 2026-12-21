import type { ScanResolution } from "../types.js";
import { db } from "../db/db.js";
import { wierszeTowarow } from "./delivery.js";
import { subiekt } from "../context.js";
import { aliasKodu } from "./ean-alias.js";
import { logEvent } from "./events.js";
import { recordEanConflict } from "./ean.js";
import { pickingLoc } from "../locs.js";
import { adresLinii } from "./dostawa-adresy.js";
import { cofnijDlaLinii, odlozeniaLinii, zgloszeniaDoWycofania } from "./cofanie-dostawy.js";

/* ── Skan towaru przy dostawie ───────────────────────────────────────────────
   Rozstrzyga, której pozycji dotyczy kod. Niczego nie odkłada.                */

/**
 * Skan towaru w kontekście dostawy → rozstrzygnięcie na linię.
 *
 * Niejednoznaczny EAN ZATRZYMUJE operację (D7): kod wskazujący >1 kartotekę
 * nigdy nie wybiera „pierwszego dopasowania". Jedyne automatyczne zawężenie:
 * gdy dokładnie jeden kandydat występuje w otwartym dokumencie.
 */
export function resolveScan(deliveryId: number, rawCode: string, user: string): ScanResolution {
  const code = rawCode.trim();
  const lines = db()
    .prepare("SELECT * FROM delivery_line WHERE delivery_id = ? ORDER BY id")
    .all(deliveryId) as Array<any>;
  const lineByTw = wierszeTowarow(lines);

  // kandydaci: po EAN (może być wiele!) albo po symbolu
  let candidates = subiekt.findProductsByEan(code);
  if (candidates.length === 0) {
    const bySym = subiekt.getProductBySymbol(code);
    if (bySym) candidates = [bySym];
  }
  if (candidates.length === 0) {
    /* Kod nadany w WERTIS — FURTKA, sprawdzana dopiero, gdy kartoteka nie zna
       kodu ani jako EAN, ani jako symbol. Bez niej kod nadany przy
       jednej dostawie nie działałby przy następnej, dopóki worker i import nie
       przepchną go do Subiekta — czyli dokładnie tam, gdzie ktoś go nadał, żeby
       działał od razu. */
    const alias = aliasKodu(code);
    const t = alias ? subiekt.getProductById(alias.twId) : undefined;
    if (t) candidates = [t];
  }
  if (candidates.length === 0) return { kind: "unknown", code };

  if (candidates.length > 1) {
    const inDoc = candidates.filter((c) => lineByTw.has(c.tw_id));
    if (inDoc.length === 1) {
      // zawężenie kontekstem dokumentu — kolizja zostaje w logu jako dług w kartotece
      logEvent("ean_conflict_autoresolved", user, inDoc[0].tw_id, {
        ean: code,
        candidates: candidates.map((c) => c.tw_id),
      });
      recordEanConflict(code, candidates.map((c) => c.tw_id), true);
      return toResolution(inDoc[0], lineByTw.get(inDoc[0].tw_id));
    }
    logEvent("ean_conflict", user, null, {
      ean: code,
      candidates: candidates.map((c) => c.tw_id),
    });
    recordEanConflict(code, candidates.map((c) => c.tw_id), false);
    return {
      kind: "conflict",
      code,
      candidates: candidates.map((c) => {
        const l = lineByTw.get(c.tw_id);
        return {
          twId: c.tw_id,
          sym: c.symbol,
          name: c.nazwa,
          inDocument: !!l,
          qtyDoc: l?.ilosc_dok ?? null,
          // kandydat JEST wierszem kartoteki, więc jednostka jest tu za darmo
          unit: c.unit ?? "",
          locExpected: l ? l.lok_oczekiwana : pickingLoc(c.lokalizacja),
        };
      }),
    };
  }

  const p = candidates[0];
  const line = lineByTw.get(p.tw_id);
  if (!line) {
    return { kind: "off_document", code, twId: p.tw_id, sym: p.symbol, name: p.nazwa };
  }
  /* Skan NIE ZAJMUJE pozycji. Jedną dostawę rozkłada jedna osoba, więc
     blokada nie rozstrzygałaby realnego sporu, a zostawiałaby wiszące
     „zajęte przez" po kolektorze odłożonym na koniec zmiany.

     Cena jest jawna: dwie osoby przy jednym kartonie mogą odłożyć tę samą
     pozycję dwa razy i licznik pokaże za dużo. Wykrywa się to na liście
     („odłożono 8 z 5") i poprawia korektą ilości, bez niczyjej zgody.       */
  return toResolution(p, line);
}

function toResolution(
  p: { tw_id: number; symbol: string; nazwa: string; unit?: string },
  line: any
): ScanResolution {
  /* Ta trasa odpowiada na SKAN TOWARU, czyli dokładnie na moment rozwinięcia
     panelu odkładania — stan musi tu być, inaczej panel pokazywałby zera do
     najbliższego odświeżenia całej dostawy. Jeden towar, jedno zapytanie. */
  const stan = subiekt.stanyDlaTowarow([line.tw_id]).get(line.tw_id);
  /* Adres liczy się TU tak samo jak na liście — to jest ekran, na który
     magazynier patrzy przed pójściem do regału, więc rozjazd tych dwóch dróg
     wysyłałby go gdzie indziej, niż pokazywała lista sekundę wcześniej. */
  const oczekiwany = adresLinii(line);
  return {
    kind: "line",
    line: {
      id: line.id,
      twId: line.tw_id,
      sym: p.symbol,
      name: p.nazwa,
      qtyDoc: line.ilosc_dok,
      qtyDone: line.ilosc_odlozona,
      unit: p.unit ?? "",
      locExpected: oczekiwany,
      locActual: line.lok_faktyczna,
      status: line.status,
      doneAt: line.done_at ?? null,
      stanMag: stan?.mag ?? 0,
      stanMgp: stan?.mgp ?? 0,
      aisle: oczekiwany ? String(oczekiwany)[0] : null,
      /* Skan otwiera panel z TEJ odpowiedzi, nie z listy — bez tych dwóch pól
         rozwinięta pozycja nie pokazałaby COFNIJ ani WYCOFAJ aż do
         najbliższego odświeżenia całej dostawy. */
      cofnij: cofnijDlaLinii(line),
      odlozenia: odlozeniaLinii(line),
      zgloszenie: zgloszeniaDoWycofania(line.delivery_id).get(line.id) ?? null,
    },
  };
}
