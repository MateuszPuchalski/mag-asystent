import type { FastifyInstance } from "fastify";
import { sesjaZadania } from "../context.js";
import { db } from "../db/db.js";
import { skladDoZaznaczenia } from "../services/koszyk-sklad.js";
import { koszeZwrotu } from "../services/kosz-wglad.js";
import { wierszeDokumentuZwrotu } from "../services/komplety.js";
import { bilansKartotek, licznikiKubelkow, listaZwrotow, zwrotyZInnymTowarem } from "../services/zwroty.js";
import { osZwrotu, zapiszNotatkeZwrotu, cofnijNotatkeZwrotu } from "../services/zwrot-os.js";
import { doDopisania } from "../services/zwrot-pozycje.js";
import { kontekstZwrotu } from "../services/droga-klienta.js";
import { stanZwrotuPieniedzy } from "../services/zwrot-pieniedzy.js";
import { uzupelnijZamowienia } from "../services/allegro-zamowienia-sync.js";
import { powiazZaleglosci } from "../services/wiazania.js";
import { kandydaciFaktury, wskazFakture } from "../services/faktury.js";
import { synchronizujAllegroZwroty } from "../services/allegro-zwroty-sync.js";
import { config } from "../config.js";
import { logEvent } from "../services/events.js";
import { stanZwrotowHealth } from "../services/allegro-zwroty-sync-state.js";
import { reconcile } from "../services/reconcile.js";
import { konflikt, kto, odmowa } from "./zwroty-bramka.js";
import { zwrotyDecyzjaRoutes } from "./zwroty-decyzja.js";
import { zwrotyKoszRoutes } from "./zwroty-kosz.js";
import { zwrotyPaczkaRoutes } from "./zwroty-paczka.js";
import { zwrotyPieniadzeRoutes } from "./zwroty-pieniadze.js";
import { zwrotyPozycjeRoutes } from "./zwroty-pozycje.js";

/* ── Trasy zwrotów klienckich ───────────────────────────────────────
   Tu stoją kolejka, synchronizacja, notatka i szczegół zwrotu. Reszta ma
   osobne pliki według czynności: `zwroty-pozycje`, `-decyzja`, `-pieniadze`,
   `-kosz` i `-paczka`. Bramka roli jest wspólna, w `zwroty-bramka.ts`.

   Korektę wystawia człowiek w Subiekcie, a panel zapisuje FAKT, że powstała.
   Do Allegro wychodzą tylko trasy z `zwroty-pieniadze.ts`: zwrot pieniędzy,
   odmowa wypłaty i wniosek o rabat.                                        */

/* Które rozjazdy rekoncyliacji należą do TEGO ekranu. Lista jawna, nie prefiks
   nazwy: `kosz_bez_powrotu` dotyczy zwrotów, choć nie nosi tego w nazwie, a
   dopisanie piątej kontroli ma być decyzją, nie skutkiem ubocznym nazewnictwa.

   PIĄTA KONTROLA: `zwrot_rozliczony_bez_korekty`. Zwrot rozliczony przez
   Allegro wychodzi z kolejki, choć u nas nie ma korekty ani oceny (decyzja
   właściciela). Kontrola stoi TU, bo w stanie systemu obsługa nie zagląda,
   a koszyk takiego zwrotu stoi zablokowany na brakującej korekcie. */
const RODZAJE_ZWROTOW = new Set([
  "zwrot_po_terminie", "zwrot_bez_przelewu", "kosz_czeka_na_korekte", "kosz_bez_powrotu",
  "zwrot_rozliczony_bez_korekty",
]);

export async function zwrotyRoutes(app: FastifyInstance) {
  await zwrotyPozycjeRoutes(app);
  await zwrotyDecyzjaRoutes(app);
  await zwrotyPieniadzeRoutes(app);
  await zwrotyKoszRoutes(app);
  await zwrotyPaczkaRoutes(app);

  /* Cała kolejka jednym strzałem razem z licznikami. Panel filtruje kubełkiem
     u siebie, więc przełączenie kubełka nie kosztuje żądania — a to jest
     dokładnie ten koszt, który ten ekran miał zdjąć. */
  app.get("/api/obsluga/zwroty", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const zwroty = listaZwrotow(db());
    return {
      zwroty, liczniki: licznikiKubelkow(zwroty),
      kartoteki: bilansKartotek(zwroty),
      stan: stanZwrotowHealth(db()),
    };
  });

  /* Alarm biura: klient wskazał powód „inny towar". Lekki odczyt, bo panel
     pyta o to co pół minuty na każdym ekranie, a pełna lista zwrotów jest
     na to za ciężka. */
  app.get("/api/obsluga/zwroty/alarm-inny-towar", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return { zwroty: zwrotyZInnymTowarem(db()) };
  });

  /* Ręczna synchronizacja zwrotów (§9, wzorzec ze skrzynki i reklamacji).

     Zgłoszenie właściciela: „dodaj przycisk do synchronizacji zwrotów". Takt
     zwrotów chodzi rzadziej niż skrzynka — zwrot ma termin w dniach, pytanie
     klienta czeka na odpowiedź — więc po nadaniu paczki biuro czekało na
     nowy zwrot nawet kilkanaście minut, patrząc na listę, która niczego nie
     mówi o tym, czy jest kompletna.

     PRZERWY, O KTÓRĄ POPROSIŁO ALLEGRO, PRZYCISK NIE OMIJA. Ale gate stoi na
     KODZIE 429, nie na samej dacie kolejnej próby: `next_attempt_at` zapisuje
     się także po sukcesie (jako „za jeden takt"), więc warunek po samej dacie
     wyłączałby przycisk przez większość doby. Agent klika wtedy, gdy najbardziej
     mu zależy — czyli dokładnie w środku limitu, gdyby limit trwał.

     Wiązanie zaległości jak przy dociąganiu zamówień: kto klika,
     chce zobaczyć AKTUALNY stan, a nie jego połowę. */
  app.post("/api/obsluga/zwroty/synchronizuj", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    if (!config.allegro.clientId) {
      return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
    }
    const przed = stanZwrotowHealth(db());
    if (przed.kodOstatniegoBledu === 429 && przed.nastepnaProba
        && Date.parse(przed.nastepnaProba) > Date.now()) {
      return reply.code(409).send({
        error: "Allegro prosi o przerwę — synchronizacja czeka",
        nastepnaProba: przed.nastepnaProba,
      });
    }
    const s = sesjaZadania()!;
    logEvent("zwroty_synchronizacja_reczna", s.user.name);
    try {
      await synchronizujAllegroZwroty();
      return { stan: stanZwrotowHealth(db()), ...powiazZaleglosci(db()) };
    } catch (e) {
      /* Zdanie z adaptera mówi, co naprawić — token, uprawnienie, limit —
         więc jedzie na ekran w całości. Sam kod HTTP nie mówi nic. Zaległość
         wiąże się mimo to: z odpowiedzią Allegro nie ma nic wspólnego. */
      return reply.code(502).send({
        error: (e as Error).message,
        stan: stanZwrotowHealth(db()), ...powiazZaleglosci(db()),
      });
    }
  });

  /* Ręczne dociągnięcie zamówień (§9, wzorzec „synchronizuj teraz" ze
     skrzynki). Bez niego diagnoza na produkcji wymagała czekania dziesięciu
     minut na najrzadszy z trzech tickerów — a to jest dokładnie ten moment,
     w którym ktoś patrzy na ekran i chce wiedzieć, czy problem jest
     w danych, czy w kodzie.

     NIE omija limitu Allegro: pobiera tyle samo co ticker i tak samo
     przerywa na 429. */
  app.post("/api/obsluga/zwroty/zamowienia", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    if (!config.allegro.clientId) {
      return reply.code(400).send({ error: "Konto Allegro nie jest sparowane" });
    }
    const s = sesjaZadania()!;
    logEvent("zwroty_zamowienia_reczne", s.user.name);
    try {
      /* `ignorujBrak`: ten przycisk pyta o WSZYSTKO, także o numery, które
         Allegro odesłało już z 404. Pamięć negatywu zamyka pętlę tickera
         i tylko jego — przycisk istnieje po to, żeby rozstrzygnąć, czy
         problem jest w danych, czy w kodzie, a taki, który przez tydzień
         cicho oddaje `pobrano: 0`, nie rozstrzyga niczego. Ryzyka pętli tu
         nie ma: klika człowiek, a limit `NA_PRZEBIEG` obowiązuje tak samo. */
      const pobrano = await uzupelnijZamowienia({ ignorujBrak: true });
      /* Powiązanie ZARAZ PO dociągnięciu: to zamówienie niesie sygnaturę,
         więc dopiero teraz jest z czego wiązać. Bez tego operator klikałby
         „dociągnij" i dalej patrzył na „Bez kartoteki" do następnego taktu.
         Korekty i koszyki tą samą drogą: kto klika „dociągnij",
         chce zobaczyć AKTUALNY stan, a nie jego część. */
      return { pobrano, ...powiazZaleglosci(db()) };
    } catch (e) {
      /* WIĄŻEMY TAKŻE PO BŁĘDZIE. Ten przycisk jest jedyną ręczną
         drogą do wiązania, a zaległość w bazie nie ma nic wspólnego z tym,
         czy Allegro właśnie odpowiedziało. Odmowa dociągnięcia zostaje
         odmową — treść błędu jedzie na ekran jak dotąd. */
      return reply.code(400).send({
        error: (e as Error).message, pobrano: 0, ...powiazZaleglosci(db()),
      });
    }
  });

  /* ── PROWADZĄCEGO I TAGÓW PRZY ZWROCIE JUŻ NIE MA ────────────
     Zgłoszenie właściciela: „uprość panel zwrotów do wymaganego minimum",
     a po pytaniu o szczegóły wskazanie wprost na sito Moje/Niczyje i tagi.

     Przy zwrocie prowadzącego NIE MA, bo zwroty prowadzi całe biuro. Bez
     tego zdania następna sesja „naprawi" to jeszcze raz.

     Reklamacje ZOSTAJĄ z prowadzącym: tam sprawę bierze konkretna osoba,
     więc pytanie „czyje to" jest prawdziwe. `stempelProwadzi*` stoi
     nietknięty. */

  /* ── NOTATKA BIURA ────────────────────────────────────────────
     Bez `autoryzuj()`: to zdanie zostaje U NAS i niczego nie obiecuje
     klientowi — czyli zwykła praca biura, tak samo jak zapis przelewu.

     Bramka wersji siedzi w serwisie i NIE odmawia przy zwrocie zamkniętym.
     Notatkę najczęściej dopisuje się właśnie po zamknięciu, gdy sprawa wraca
     pytaniem; bramka na stanie końcowym kazałaby wybierać między poprawną
     kolejnością pracy a zapisaniem ustalenia. */
  app.post<{ Params: { id: string }; Body: { notatka?: string | null; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/notatka", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const n = req.body?.notatka;
      if (n !== null && n !== undefined && typeof n !== "string") {
        return reply.code(400).send({ error: "Pole `notatka` musi być tekstem albo `null`" });
      }
      try {
        return zapiszNotatkeZwrotu(db(), Number(req.params.id), n ?? null, kto(),
          req.body?.wersja);
      } catch (e) { return konflikt(reply, e); }
    });

  /* Cofnięcie zamiast potwierdzenia (§25a.5) — notatka jest polem swobodnym,
     które nadpisuje ten, kto pisze ostatni. */
  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/notatka/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return cofnijNotatkeZwrotu(db(), Number(req.params.id), kto(), req.body?.wersja);
      } catch (e) { return konflikt(reply, e); }
    });

  /* ── ROZJAZDY ZWROTÓW ─────────────────────────────────────────
     Rekoncyliacja zna cztery kontrole dotyczące zwrotów i rysowała je
     WYŁĄCZNIE w `/biuro`, czyli nie tam, gdzie pracuje obsługa. Raport, który
     trzeba otworzyć na drugim ekranie, nie chroni przed niczym.

     WĄSKA TRASA, a nie `/api/reconcile` z `routes/device.ts`: tamta nie ma
     bramki ról i niesie całą halę razem z lokalizacjami kartotek. Panel
     obsługi ma dostać to, co jego, i nic poza tym. */
  app.get("/api/obsluga/zwroty/rozjazdy", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return {
      rozjazdy: reconcile().rozjazdy.filter((r) => RODZAJE_ZWROTOW.has(r.rodzaj)),
    };
  });

  /* EKSPORTU CSV JUŻ NIE MA — właściciel wskazał go wprost jako
     niepotrzebny. Wynosił loginy kupujących do pliku na dysku, czyli poza
     politykę danych zwrotów, i zostawiał ślad `zwroty_eksport` właśnie
     dlatego. Odpadło jedno i drugie. */

  app.get<{ Params: { id: string } }>("/api/obsluga/zwroty/:id", async (req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const id = Number(req.params.id);
    /* Filtr po identyfikatorze, nie `.find` po całej historii — koszt i powód
       stoją przy `listaZwrotow`. */
    const jeden = listaZwrotow(db(), Date.now(), { id });
    const zwrot = jeden.length ? jeden[0] : null;
    if (!zwrot) return reply.code(404).send({ error: "Nie znaleziono zwrotu" });
    /* Kandydatów liczymy TYLKO wtedy, gdy dokumentu jeszcze nie ma. Przy
       zwrocie z dokumentem lista nie ma komu służyć, a przebiega okno
       sześćdziesięciu dni sprzedaży. */
    const kandydaci = zwrot.faktura.dokId === null ? kandydaciFaktury(id, db()) : [];
    return {
      zwrot, os: osZwrotu(db(), id), kandydaciFaktury: kandydaci,
      /* Stan zapisu do Allegro. Liczy go SERWER, bo to on zna
         przeszkody: brak identyfikatora płatności, pobranie, brak kwoty.
         Panel powtarzający tę regułę rozjechałby się z nią przy pierwszej
         zmianie — a rozjazd znaczyłby tu przycisk obiecujący pracę, której
         serwer nie przyjmie. */
      pieniadze: stanZwrotuPieniedzy(db(), id),
      /* Czego jeszcze z tego zamówienia nie ma w zwrocie. Liczone tutaj,
         a nie w kolejce: lista jest potrzebna dopiero przy otwartym zwrocie. */
      doDopisania: doDopisania(id, db()),
      /* CO NAPRAWDĘ WEJDZIE DO KOSZYKA. Komplet sprzedany jedną
         ofertą leży na magazynie osobno, a rozbicie ma tylko paragon.

         TYLKO W SZCZEGÓLE, nigdy w kolejce: `skladPozycji` pyta o dokument,
         o zamówienie i o mapowanie każdej oferty, a kolejka liczy naraz
         wszystkie zwroty. Ta sama zasada co przy liście wyżej. */
      /* Z ZAZNACZENIEM: ekran ma pokazać nie tylko CO wejdzie, ale
         i co już leży w koszyku — inaczej ptaszek rysowałby się z nadziei. */
      sklady: Object.fromEntries(
        zwrot.pozycje.map((p) => [p.id, skladDoZaznaczenia(db(), p.id)])),
      /* Wiersze paragonu — materiał do RĘCZNEGO składu. Jeden raz na
         zwrot, nie raz na pozycję: dokument jest jeden, a kopiowanie go przy
         każdej pozycji rozdęłoby odpowiedź o to samo. */
      wierszeDokumentu: wierszeDokumentuZwrotu(db(), id),
      /* Reklamacje i droga tego zakupu (S1 i S3 spoiwa,
         `docs/obsluga-klienta-calosc.md`). Bez nich biuro oddałoby pieniądze,
         nie wiedząc o otwartej reklamacji o ten sam towar.

         TYLKO W SZCZEGÓLE, jak składy wyżej i z tego samego powodu: kolejka
         liczy naraz wszystkie zwroty, a ten odczyt pyta o każde zamówienie
         osobno. */
      ...kontekstZwrotu(db(), id),
      /* Kosze z towarem tego zwrotu — druga strona wiązania
         kosz ↔ zwrot, powód przy `koszeZwrotu`. */
      kosze: koszeZwrotu(id),
    };
  });

  /* Wskazanie dokumentu sprzedaży przez człowieka. `dokId: null`
     ZDEJMUJE powiązanie i to jest droga wyjścia z pomyłki, a nie brak funkcji
     (§25a.5 — cofnięcie zamiast potwierdzenia).

     Bez `autoryzuj()`: to zwykła praca biura, nie operacja uprzywilejowana —
     ten sam argument co przy potwierdzeniu kartoteki wyżej. */
  app.post<{ Params: { id: string }; Body: { dokId?: number | null } }>(
    "/api/obsluga/zwroty/:id/faktura", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const dokId = req.body?.dokId == null ? null : Number(req.body.dokId);
      if (dokId !== null && !Number.isInteger(dokId)) {
        return reply.code(400).send({ error: "Zły identyfikator dokumentu" });
      }
      try {
        return { faktura: wskazFakture(db(), Number(req.params.id), dokId, kto()) };
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });
}
