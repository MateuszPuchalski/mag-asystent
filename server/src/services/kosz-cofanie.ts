import { db, transaction } from "../db/db.js";
import { BladKosza, wierszKosza } from "./kosz-wspolne.js";
import { type SzczegolKosza, szczegolKosza } from "./kosze.js";
import { rodzenstwo } from "./kosz-rozkladanie.js";
import { logEvent } from "./events.js";

/* ── Cofanie pomyłek ─────────────────────────────────────────────────────────
   Rozkładanie to praca w rękawicy, przy koszu, jedną ręką — pomyłka jest
   normalnym elementem tej pracy, nie wyjątkiem.

   Granica jest jedna i przechodzi przez SUBIEKTA. Dopóki zapis czeka
   w kolejce, aplikacja go anuluje i cofa wszystko bez śladu w bazie firmy.
   Gdy zapis już poszedł, cofnięcia NIE MA: aplikacja nie ma prawa udawać, że
   dokument albo adres w Subiekcie nie istnieje. Zostaje wtedy droga wprzód —
   poprawienie adresu kolejnym skanem (`odlozPozycje` na pozycji odłożonej)
   albo dokument z biura.                                                     */

/**
 * Zadanie kolejki da się jeszcze anulować — czyli nie dotknęło Subiekta.
 *
 * `null` znaczy „nie było zadania" i jest równie dobre jak anulowane: przy
 * odkładaniu na własną półkę zapis adresu w ogóle nie powstaje.
 */
function anulujJesliCzeka(queueId: number | null | undefined, coTo: string): void {
  if (queueId == null) return;
  const d = db();
  const z = d.prepare("SELECT status FROM sfera_queue WHERE id = ?").get(queueId) as
    | { status: string }
    | undefined;
  if (!z || z.status === "cancelled") return;
  if (z.status !== "pending") {
    throw new BladKosza(
      400,
      `${coTo} jest już w Subiekcie (${z.status}) — tego aplikacja nie cofnie. ` +
        "Popraw skanem właściwego regału albo dokumentem w biurze."
    );
  }
  d.prepare(
    "UPDATE sfera_queue SET status='cancelled', processed_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?"
  ).run(queueId);
}

/**
 * Cofnięcie ODŁOŻENIA pozycji — pomyłka przy skanie regału.
 *
 * Bez bramki roli, wzorem korekty ilości przy dostawie: to poprawianie
 * WŁASNEJ pomyłki w trakcie pracy, nie orzeczenie o niczym. Ślad z nazwiskiem
 * i oboma adresami zostaje w dzienniku.
 */
export function cofnijOdlozenie(pozycjaId: number, autor: string): SzczegolKosza {
  const d = db();
  const p = d.prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  if (p.status !== "done") throw new BladKosza(400, "Ta pozycja nie jest odłożona");
  const kosz = wierszKosza(p.kosz_id as number);
  if (kosz.status !== "zamkniety") {
    throw new BladKosza(400, "Kosz jest już zakończony — najpierw cofnij zakończenie");
  }

  anulujJesliCzeka(p.loc_queue_id as number | null, "Zapis adresu");
  /* CAŁA SKLEJONA LINIJKA — magazynier cofa to, co widzi, a widzi
     jeden wiersz z sumaryczną ilością. Cofnięcie samego lidera zostawiłoby
     resztę odłożoną i rozbiło linijkę na dwie, bez żadnego ruchu na hali. */
  const grupa = rodzenstwo(p);
  transaction(d, () => {
    const cofnij = d.prepare(
      `UPDATE kosz_pozycja SET status='todo', lok_faktyczna=NULL,
              odlozono_at=NULL, odlozono_przez=NULL, loc_queue_id=NULL WHERE id=?`);
    for (const w of grupa) cofnij.run(w.id);
    logEvent("kosz_putaway_cofniete", autor, p.tw_id as number, {
      koszId: kosz.id,
      pozycjaId,
      ...(grupa.length > 1 ? { pozycje: grupa.map((w) => w.id) } : {}),
      symbol: p.symbol,
      byloNa: p.lok_faktyczna,
    });
  })();
  return szczegolKosza(kosz.id);
}

/** Cofnięcie POMINIĘCIA — pozycja wraca do pracy, bez śladu po powodzie. */
export function cofnijPominiecie(pozycjaId: number, autor: string): SzczegolKosza {
  const d = db();
  const p = d.prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  if (p.status !== "skipped") throw new BladKosza(400, "Ta pozycja nie jest pominięta");
  const kosz = wierszKosza(p.kosz_id as number);
  if (kosz.status !== "zamkniety") {
    throw new BladKosza(400, "Kosz jest już zakończony — najpierw cofnij zakończenie");
  }

  /* Cała sklejona linijka, jak przy odłożeniu: pominięcie dotyczyło
     wszystkich sztuk tego towaru, więc cofa się je razem. */
  const grupa = rodzenstwo(p);
  const wroc = d.prepare(
    `UPDATE kosz_pozycja SET status='todo', powod=NULL, pominieto_at=NULL,
            zalatwione_at=NULL, zalatwione_przez=NULL, zalatwione_notatka=NULL
     WHERE id=?`);
  for (const w of grupa) wroc.run(w.id);
  logEvent("kosz_pominiecie_cofniete", autor, p.tw_id as number, {
    koszId: kosz.id,
    pozycjaId,
    ...(grupa.length > 1 ? { pozycje: grupa.map((w) => w.id) } : {}),
    symbol: p.symbol,
    bylPowod: p.powod,
  });
  return szczegolKosza(kosz.id);
}

/**
 * Cofnięcie ZAKOŃCZENIA kosza — kliknięte za wcześnie albo nie na tym koszu.
 *
 * Kosz wraca do rozkładania, a pozycje zostają tam, gdzie były: odłożone
 * odłożonymi, pominięte pominiętymi. Cofa się STAN KOSZA, nie cudzą pracę.
 *
 * Kosz z dokumentu MM nie kolejkuje niczego, więc cofa się zawsze. Kosz
 * WERTIS ma po jednym MM na pozycję i tu obowiązuje granica Subiekta:
 * wszystkie muszą jeszcze czekać w kolejce. Jedno przetworzone MM znaczy stan
 * już przesunięty i cofnięcie zostawiłoby aplikację w niezgodzie z bazą firmy.
 */
export function cofnijZakonczenie(koszId: number, autor: string): SzczegolKosza {
  const kosz = wierszKosza(koszId);
  if (kosz.status !== "rozlozony") throw new BladKosza(400, "Ten kosz nie jest zakończony");

  const d = db();
  const pozycje = d
    .prepare("SELECT id, symbol, mm_queue_id FROM kosz_pozycja WHERE kosz_id = ?")
    .all(koszId) as Array<{ id: number; symbol: string; mm_queue_id: number | null }>;

  /* Najpierw SPRAWDZAMY wszystkie zadania, dopiero potem anulujemy. Inaczej
     odmowa przy trzeciej pozycji zostawiłaby dwa MM anulowane, a kosz nadal
     zakończony — stan gorszy niż przed kliknięciem. */
  for (const p of pozycje) {
    if (p.mm_queue_id == null) continue;
    const z = d.prepare("SELECT status FROM sfera_queue WHERE id = ?").get(p.mm_queue_id) as
      | { status: string }
      | undefined;
    if (z && z.status !== "pending" && z.status !== "cancelled") {
      throw new BladKosza(
        400,
        `MM na ${p.symbol || p.id} jest już w Subiekcie (${z.status}) — zakończenia nie cofnie ` +
          "aplikacja. Dokument odwrotny wystawia biuro."
      );
    }
  }

  /* MM POWROTNE siedzi przy KOSZU, nie przy pozycji. Bez tego kosz wracałby
     do rozkładania z dokumentem już zamówionym, a drugie ZAKOŃCZ oddałoby
     to samo stare zadanie. Granica Subiekta jest ta sama co wyżej:
     czekające anulujemy, wykonanego nie ruszamy. */
  if (kosz.powrot_queue_id != null) {
    const z = d.prepare("SELECT status FROM sfera_queue WHERE id = ?").get(kosz.powrot_queue_id) as
      | { status: string }
      | undefined;
    if (z && z.status !== "pending" && z.status !== "cancelled") {
      throw new BladKosza(
        400,
        `MM powrotne kosza ${kosz.kod} jest już w Subiekcie (${z.status}) — zakończenia nie ` +
          "cofnie aplikacja. Dokument odwrotny wystawia biuro."
      );
    }
  }

  transaction(d, () => {
    for (const p of pozycje) anulujJesliCzeka(p.mm_queue_id, "MM");
    anulujJesliCzeka(kosz.powrot_queue_id, "MM powrotne");
    d.prepare("UPDATE kosz_pozycja SET mm_queue_id=NULL WHERE kosz_id=?").run(koszId);
    d.prepare(
      `UPDATE kosz SET status='zamkniety', rozlozono_at=NULL, rozlozono_przez=NULL,
                       powrot_queue_id=NULL WHERE id=?`
    ).run(koszId);
    logEvent("kosz_zakonczenie_cofniete", autor, null, {
      koszId,
      kod: kosz.kod,
      pozycji: pozycje.length,
      mmAnulowanych: pozycje.filter((p) => p.mm_queue_id != null).length,
      powrotAnulowany: kosz.powrot_queue_id != null,
    });
  })();
  return szczegolKosza(koszId);
}

/**
 * Jedno „cofnij" na pozycję — serwer sam wie, co cofa.
 *
 * Magazynier nie ma obowiązku pamiętać, czy pomylił się przy odkładaniu, czy
 * przy pomijaniu; widzi jeden przycisk i klika. Rozróżnienie jest tu, a nie
 * w kolektorze, bo stan pozycji zna baza.
 */
export function cofnijPozycje(pozycjaId: number, autor: string): SzczegolKosza {
  const p = db().prepare("SELECT status FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | { status: string }
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  return p.status === "skipped"
    ? cofnijPominiecie(pozycjaId, autor)
    : cofnijOdlozenie(pozycjaId, autor);
}
