import { type Db, transaction } from "../db/db.js";
import { logEvent } from "./events.js";
import { ZwrotConflict } from "./zwrot-zapis.js";

/* ── Paczka nieodebrana przez klienta ────────────────────────────────────────
   Jedyny zwrot, który zakłada biuro, a nie Allegro.                        */

/**
 * Rejestracja paczki, która wróciła NIEODEBRANA — jedyna definicja kształtu
 * takiego wiersza. Woła ją `przyjmijNieodebrana`.
 *
 * Allegro takiego bytu nie zna: `CustomerReturn` powstaje z DEKLARACJI klienta,
 * a nieodebrana przesyłka wraca sama i zwrotem nigdy nie zostanie. Pieniądze
 * i tak trzeba oddać, więc paczka idzie TĄ SAMĄ kolejką — ale z jawnym
 * oznaczeniem `zrodlo = "nieodebrana"`, żeby nigdzie nie udawała zgłoszenia.
 *
 * Identyfikator dostaje przedrostek `nieodebrana:`. Dwie rzeczy naraz: nigdy
 * nie zderzy się z UUID-em z Allegro, więc synchronizator go nie tknie, i widać
 * na pierwszy rzut oka, że to nasz wiersz, a nie cudzy.
 *
 * Gdy podany numer zamówienia jest już w bazie, pozycje przepisujemy z niego —
 * bez nich zwrot nie miałby czego wycenić, a operator nie wie, co w paczce
 * jest, dopóki jej nie otworzy.
 *
 * Login i nazwę odbiorcy zapisujemy do KOLUMN, zamiast liczyć na złączenie
 * przy każdym odczycie: zwrot ma zostać odnajdywalny także wtedy, gdy
 * zamówienie wypadnie z okna synchronizacji.
 */
export function zarejestrujNieodebrana(
  database: Db, dane: { waybill?: string | null; orderId?: string | null },
  kto: { id: number; name: string }, teraz = new Date(),
): { zwrotId: number; pozycji: number } {
  const waybill = (dane.waybill ?? "").trim();
  const orderId = (dane.orderId ?? "").trim() || null;
  /* Uchwytem jest numer listu ALBO zamówienie: przycisk przy wyniku szukania
     zna zamówienie zawsze, a listu nie, gdy biuro szukało bez skanu naklejki. */
  if (!waybill && !orderId) {
    throw new Error("Numer listu przewozowego jest tu jedynym uchwytem — podaj go.");
  }

  const konto = database.prepare("SELECT id FROM channel_account ORDER BY id LIMIT 1")
    .get() as { id: number } | undefined;
  if (!konto) throw new Error("Brak konta kanału — sparuj konto Allegro: /obsluga → STAN SYSTEMU → KONTO ALLEGRO.");

  const external = `nieodebrana:${waybill || orderId}`;
  const juz = database.prepare(
    "SELECT id FROM zwrot_klienta WHERE channel_account_id=? AND external_id=?")
    .get(konto.id, external) as { id: number } | undefined;
  if (juz) throw new Error(`Ta paczka jest już zarejestrowana (zwrot ${juz.id}).`);

  const at = teraz.toISOString();

  /* Zamówienie czytamy PRZED wstawieniem, bo niesie login. Pozycje idą niżej
     własnym zapytaniem — tamto jest starsze i działa, a dublowanie odczytu
     jednego wiersza przy rejestracji jednej paczki nic nie kosztuje. */
  const zam = orderId
    ? database.prepare(`SELECT kupujacy_login, odbiorca_nazwa FROM zamowienie_klienta
         WHERE channel_account_id=? AND external_id=?`)
      .get(konto.id, orderId) as
      { kupujacy_login: string | null; odbiorca_nazwa: string | null } | undefined
    : undefined;
  const login = zam?.kupujacy_login ?? null;
  /* Adres dostawy bywa inny niż kupujący i to WŁAŚNIE ta nazwa stoi na kartonie. */
  const odbiorca = zam?.odbiorca_nazwa ?? null;

  return transaction(database, () => {
    database.prepare(`INSERT INTO zwrot_klienta
      (channel_account_id,external_id,order_id,created_at,paczka_at,dostarczono_at,
       zrodlo,waybill,kupujacy_login,odbiorca_nazwa,synced_at)
      VALUES (?,?,?,?,?,?,'nieodebrana',?,?,?,?)`).run(
      konto.id, external, orderId, at,
      /* Paczka JEST u nas — inaczej nie byłoby czego rejestrować. To jedyny
         zwrot, przy którym datę powrotu znamy na pewno, więc `dostarczono_at`
         wpisuje się od razu zamiast czekać na tracking, którego tu nie ma:
         przy paczce nieodebranej nie znamy przewoźnika, a Allegro nie zna
         samego zwrotu. */
      at, at, waybill || null, login, odbiorca, at);
    const zwrotId = Number((database.prepare(
      "SELECT id FROM zwrot_klienta WHERE channel_account_id=? AND external_id=?")
      .get(konto.id, external) as { id: number }).id);

    let pozycji = 0;
    if (orderId) {
      const poz = database.prepare(`SELECT p.offer_id, p.nazwa, p.ilosc, p.cena_grosze, p.waluta
        FROM zamowienie_klienta_pozycja p
        JOIN zamowienie_klienta k ON k.id = p.zamowienie_id
       WHERE k.channel_account_id=? AND k.external_id=?`)
        .all(konto.id, orderId) as Array<Record<string, unknown>>;
      /* Przyrostek liczy się per POWTÓRZENIE, nie per wiersz: numer wiersza
         w kluczu zderzałby się w migracji z prawdziwym duplikatem sąsiada. */
      const wystapienia = new Map<string, number>();
      poz.forEach((p) => {
        const baza = `${p.offer_id ?? ""}|${p.nazwa}`;
        const n = (wystapienia.get(baza) ?? 0) + 1;
        wystapienia.set(baza, n);
        database.prepare(`INSERT INTO zwrot_klienta_pozycja
          (zwrot_id,offer_id,nazwa,ilosc,cena_grosze,waluta,klucz)
          VALUES (?,?,?,?,?,?,?)`).run(
          zwrotId, (p.offer_id as string) ?? null, String(p.nazwa), Number(p.ilosc),
          Number(p.cena_grosze), String(p.waluta ?? "PLN"),
          `${baza}${n > 1 ? `|#${n}` : ""}`);
      });
      pozycji = poz.length;
    }

    /* W dzienniku SAME FAKTY, nie dane osobowe. Zdarzenie odpowiada na pytanie
       „skąd ten wiersz", a do tego wystarczy, że uchwyt był; login i nazwa
       odbiorcy leżą w kolumnach zwrotu i stamtąd się je czyta. */
    logEvent("zwrot_nieodebrana", kto.name, null,
      { zwrotId, orderId, pozycji, zLoginem: login !== null,
        zOdbiorca: odbiorca !== null, przewoznik: null }, kto.id, database);
    return { zwrotId, pozycji };
  })();
}

/**
 * Paczka nieodebrana przyjęta JEDNYM KLIKIEM z wyniku szukania.
 *
 * Paczka dostaje ocenę, koszyk, automat ZW i ślad oddanych pieniędzy, jak
 * każdy zwrot. Przycisk stoi przy zamówieniu, które operator już wskazał,
 * więc pyta o nic: pozycje, login i odbiorcę bierze z zamówienia.
 *
 * TRZY BRAMKI, każda przed zapisem, każda z własnym zdaniem:
 * - zamówienia nie ma w bazie — bez niego zwrot nie miałby pozycji, czyli
 *   niczego do wyceny;
 * - zamówienie nie ma pozycji — to samo z drugiej strony;
 * - zamówienie ma już zwrot — drugi wiersz to druga kwota do oddania za ten
 *   sam towar. Jedno zamówienie bywa dwiema paczkami, ale tę rzadkość biuro
 *   rozstrzyga na istniejącym zwrocie, a nie drugim kliknięciem.
 */
export function przyjmijNieodebrana(
  database: Db, dane: { orderId: string; waybill?: string | null },
  kto: { id: number; name: string }, teraz = new Date(),
): { zwrotId: number; pozycji: number } {
  const orderId = (dane.orderId ?? "").trim();
  if (!orderId) throw new Error("Wskaż zamówienie, którego paczka wróciła.");
  const konto = database.prepare("SELECT id FROM channel_account ORDER BY id LIMIT 1")
    .get() as { id: number } | undefined;
  if (!konto) throw new Error("Brak konta kanału — sparuj konto Allegro: /obsluga → STAN SYSTEMU → KONTO ALLEGRO.");

  const zam = database.prepare(`SELECT k.id,
      (SELECT COUNT(*) FROM zamowienie_klienta_pozycja p WHERE p.zamowienie_id = k.id) AS pozycji
      FROM zamowienie_klienta k WHERE k.channel_account_id=? AND k.external_id=?`)
    .get(konto.id, orderId) as { id: number; pozycji: number } | undefined;
  if (!zam) {
    throw new ZwrotConflict(
      "Nie znam tego zamówienia — wyszukaj klienta po pełnym loginie, żeby pobrać je z Allegro.",
      { orderId });
  }
  if (!Number(zam.pozycji)) {
    throw new ZwrotConflict("Zamówienie nie ma pozycji, więc zwrot nie miałby czego wycenić.",
      { orderId });
  }
  const byl = database.prepare(`SELECT id, COALESCE(reference_number, external_id) AS numer
      FROM zwrot_klienta WHERE channel_account_id=? AND order_id=? ORDER BY id LIMIT 1`)
    .get(konto.id, orderId) as { id: number; numer: string } | undefined;
  if (byl) {
    throw new ZwrotConflict(
      `To zamówienie ma już zwrot ${byl.numer.replace(/^nieodebrana:/, "")} — pracuj na nim.`,
      /* Identyfikator jedzie z odmową, żeby panel mógł ten zwrot otworzyć:
         odmowa, po której trzeba go jeszcze szukać, to drugi krok za darmo. */
      { zwrotId: Number(byl.id) });
  }
  return zarejestrujNieodebrana(database, { orderId, waybill: dane.waybill ?? null }, kto, teraz);
}
