import { db } from "../db/db.js";
import { utworzZadanie, type RodzajZadania } from "./zadania-terenowe.js";
import { ustawStatus } from "./rozmowa-status.js";

const SKRZYNKA = "skrzynka";

/**
 * Zleca pomiar z konkretnej wiadomości.
 *
 * Kontekst składa SERWER z zapisanego wiersza, nie klient. Agent podaje
 * wyłącznie identyfikatory; treść pytania i numer oferty biorą się z bazy.
 * Dzięki temu nie da się wysłać na halę zadania wskazującego na cudzą ofertę.
 */
export function zlecPomiar(
  rozmowaId: number, messageId: number, instrukcja: string, autor: { id: number; name: string },
  twId: number | null = null,
  /* Rodzaj i tytuł z zewnątrz, bo tą samą drogą idzie krok przepływu
     kategorii. Kontekst, powiązanie z osią i status rozmowy są te same,
     a druga kopia tej funkcji rozjechałaby się przy pierwszej poprawce. */
  zadanie: { rodzaj: RodzajZadania; tytul: string } | null = null,
) {
  const m = db().prepare(`
    SELECT m.body, m.related_object_type AS typ, m.related_object_id AS oferta, c.subject AS klient
      FROM message m JOIN conversation c ON c.id=m.conversation_id
     WHERE m.id=? AND m.conversation_id=?
  `).get(messageId, rozmowaId) as Record<string, unknown> | undefined;
  if (!m) throw new Error("Wiadomość źródłowa nie należy do tej rozmowy");

  const oferta = String(m.typ ?? "") === "OFFER" ? String(m.oferta) : null;
  const dodatkowa = (instrukcja ?? "").trim();

  /* ── HALA DOSTAJE ZDANIE, NIE DOSSIER ───────────────────────────────────
     Zgłoszenie właściciela: „zadania zlecane dla magazynu mają za dużo
     informacji; powinno być tylko, jakiego produktu dotyczy zadanie — lub bez
     produktu — i co ma zrobić".

     Dekalog ergonomii, punkt 2: pierwszeństwo ma to, co rozstrzyga bieżącą
     czynność.

     WSKAZÓWKA JEST OBOWIĄZKOWA: zadanie bez zdania „co zrobić" to zadanie,
     którego nie da się wykonać. Tłumaczenie pytania klienta na
     polecenie dla hali jest pracą agenta, nie magazyniera.                 */
  if (!dodatkowa) {
    throw new Error("Napisz, co ma zrobić hala — bez tego zadanie jest nie do wykonania");
  }

  /* Kartoteka WSKAZANA przez agenta to co innego niż WYWIEDZIONA z oferty.
     Pierwsza jest jego wyborem i tak ma być podpisana; druga będzie faktem
     z Allegro, gdy dojdzie pobieranie ofert. Biuro i audyt muszą widzieć
     różnicę — projekt panelu §4.3 zabrania mieszać fakty z różnych źródeł
     bez pokazania pochodzenia. Dziś synchronizator ofert nie pobiera, więc
     bez wskazania agenta `tw_id` zostaje puste; zgadywanie byłoby gorsze
     niż uczciwy brak.

     Te trzy zdania zostają w `kontekst`, czyli przy karcie zadania W BIURZE.
     Nie kasujemy ich: karta zadania nie ma odnośnika do rozmowy, więc byłby
     to jedyny ślad po tym, skąd zlecenie się wzięło. */
  const kontekst = [
    `Pytanie klienta: ${String(m.body)}`,
    oferta ? `Oferta Allegro: ${oferta}` : "Brak powiązania z ofertą Allegro.",
    twId != null ? `Kartotekę wskazał(a) ${autor.name}, nie wynika z oferty.` : "",
  ].filter(Boolean).join("\n");

  const utworzone = utworzZadanie({
    rodzaj: zadanie?.rodzaj ?? "pomiar",
    /* Tytuł jest etykietą DLA BIURA — po nim odnajduje się zadanie na liście
       wśród kilkunastu innych. Kolektor go nie pokazuje: na halę idzie towar
       i polecenie, a „Pomiar z rozmowy — Client:128497280" nie jest ani
       jednym, ani drugim. */
    tytul: zadanie?.tytul ?? `Pomiar z rozmowy — ${String(m.klient ?? "klient")}`,
    instrukcja: dodatkowa, kontekst,
    twId, zrodlo: SKRZYNKA, zrodloRef: String(rozmowaId),
  }, autor);

  /* Powiązanie idzie kluczami obcymi modelu kanonicznego, a nie samym
     `zrodlo_ref` — dzięki temu wynik wraca na oś TEJ rozmowy i tej wiadomości. */
  db().prepare("UPDATE zadanie_terenowe SET conversation_id=?, message_id=? WHERE id=?")
    .run(rozmowaId, messageId, utworzone.id);
  /* ZLECONY POMIAR PRZESTAWIA STATUS. Bez tego `waiting_for_internal`
     z §7 stał w liście dopuszczonych wartości i nie miał ani jednego nadawcy:
     agent musiałby wybrać go ręcznie z listy, choć fakt już się wydarzył.
     Wyjście z tego stanu jest równie automatyczne — zdejmuje go wynik z hali
     (`dopiszZdarzenieWyniku`). */
  ustawStatus(db(), rozmowaId, "waiting_for_internal", autor.id, null);
  return { ...utworzone, conversationId: rozmowaId, messageId };
}
