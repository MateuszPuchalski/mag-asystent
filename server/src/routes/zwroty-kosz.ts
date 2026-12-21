import type { FastifyInstance } from "fastify";
import { subiekt } from "../context.js";
import { db } from "../db/db.js";
import { koszykiBezDokumentu, wypuscMmMimoKorekt, zamknijKosz } from "../services/koszyk-mm.js";
import { otwarteKoszyki, zalozKoszyk, usunKoszyk, WyborKoszyka } from "../services/kosze-zwrotow.js";
import { dolozTowar, zdejmijTowar } from "../services/koszyk-towar.js";
import { towarZKodu } from "../services/kosz-rozkladanie.js";
import { pozycjeNaOutlet, przeniesionoNaOutlet } from "../services/zwrot-outlet.js";
import { kto, odmowa } from "./zwroty-bramka.js";

/* Regał outletowy i koszyki zwrotów. */
export async function zwrotyKoszRoutes(app: FastifyInstance) {
  /* ── Regał outletowy obsługiwany ręką ────────────────────────
     Decyzja właściciela: „na razie będziemy obsługiwać
     outlet ręcznie". Magazyn outletowy istnieje w Subiekcie, w aplikacji nie
     jest skonfigurowany, a regał jest jeden i oglądają go klienci stacjonarni.

     Stąd kształt tych dwóch tras: aplikacja nie wystawia tu ŻADNEGO dokumentu.
     Mówi tylko, co czeka na przeniesienie, i przyjmuje meldunek, że już nie
     czeka. Bez tej listy ocena „outlet" nie prowadziłaby donikąd. */
  app.get("/api/obsluga/zwroty/outlet", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return { pozycje: pozycjeNaOutlet(db()) };
  });

  app.post<{ Body: { pozycjaId?: number; twId?: number | null } }>(
    "/api/obsluga/zwroty/outlet/przeniesiono", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const id = Number(req.body?.pozycjaId);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ error: "Wskaż pozycję, którą przeniesiono." });
      }
      /* `twId` wskazuje składnik kompletu; bez niego meldunek dotyczy całej
         pozycji. Zły numer to 400, a nie cichy meldunek o całości. */
      const surowy = req.body?.twId;
      const twId = surowy == null ? null : Number(surowy);
      if (twId !== null && (!Number.isFinite(twId) || twId <= 0)) {
        return reply.code(400).send({ error: "Zły numer kartoteki składnika (`twId`)." });
      }
      try {
        return przeniesionoNaOutlet(db(), id, kto(), new Date(), twId);
      } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    });

  /* ── Koszyk zwrotów ──────────────────────────────────────────
     Obieg biura, opisany przez właściciela: „gdy agent zasiada do zwrotów, to
     otwiera pustą MM i dodaje kolejno przedmioty ze zwrotów; gdy koszyk się
     zapełni, zamyka MM i tak w kółko".

     DOKŁADANIA NIE MA W TRASACH i to jest cała sztuczka: dokłada ocena „na
     stan", którą operator i tak naciska. Osobna trasa kazałaby powiedzieć dwa
     razy to samo. Tutaj stoi więc wyłącznie ODCZYT stanu koszyka i jedno
     DOMKNIĘCIE. */
  app.get("/api/obsluga/zwroty/kosz", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    /* `czekajace` jest polem ADDYTYWNYM: koszyki zamknięte bez
       dokumentu nie należą do żadnego operatora — to praca biura, nie jego
       biurka. Stary panel je zignoruje.

       SZERSZE NIŻ SAME BRAKI KOREKT: kosz, któremu Sfera odrzuciła MM,
       inaczej nie byłby widoczny nigdzie. Nazwa pola zostaje, bo
       zmiana nazwy w umowie z panelem kosztowałaby tyle, co cała ta poprawka,
       a czekaniem to nadal jest. */
    return {
      /* DWA koszyki — zwroty i odpad. Lista, nie pole: trzeci
         rodzaj (przecena?) nie ma wtedy zmieniać kształtu odpowiedzi. */
      kosze: otwarteKoszyki(db(), kto()),
      czekajace: koszykiBezDokumentu(db()),
    };
  });

  /* ── Towar dołożony ręką: skan albo kartoteka ──────────────────
     Zgłoszenie właściciela: „dodaj możliwość dodawania produktów do koszyka
     zwrotowego poprzez zeskanowanie produktu lub wybranie go z kartoteki".

     JEDNA TRASA NA OBIE DROGI, bo to jedno pytanie: „który to towar". Kod
     z czytnika rozpoznaje ta sama drabinka co na kolektorze (EAN, alias EAN,
     symbol) i wtedy odpowiedź jest JEDNA i oznaczona `dokladne`. Gdy kod nie
     pasuje do niczego, pytanie zamienia się w szukanie po kartotece — z tą
     samą furtką na literówki, z której korzysta karta towaru.

     Odczyt bez zapisu: dziennik dostaje dopiero dołożenie. Zapisywanie każdej
     wpisanej litery robiłoby z pola szukania rejestr ruchów operatora. */
  app.get<{ Querystring: { q?: string } }>(
    "/api/obsluga/zwroty/kosz/towary", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const q = String(req.query?.q ?? "").trim();
      if (!q) return { towary: [], dokladne: false, przyblizone: false };

      const zeSkanu = towarZKodu(q);
      if (zeSkanu) {
        return {
          /* Stan przy trafieniu ze skanu zostaje `null` i to nie jest brak
             danych: kod z czytnika ROZSTRZYGA, który to towar, a liczba na
             magazynie pomaga dopiero przy wybieraniu z listy. */
          towary: [{
            twId: zeSkanu.tw_id, symbol: zeSkanu.symbol, nazwa: zeSkanu.nazwa,
            ean: zeSkanu.ean || null, stanMag: null,
          }],
          dokladne: true, przyblizone: false,
        };
      }
      const { wyniki, przyblizone } = subiekt.szukajZFurtka(q, 20);
      return {
        towary: wyniki.map((t) => ({
          twId: t.id, symbol: t.sym, nazwa: t.name, ean: t.ean || null, stanMag: t.mag,
        })),
        dokladne: false, przyblizone,
      };
    });

  app.post<{ Body: { twId?: number; ilosc?: number; rodzaj?: string; koszId?: number } }>(
    "/api/obsluga/zwroty/kosz/towar", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const twId = Number(req.body?.twId);
      if (!Number.isFinite(twId) || twId <= 0) {
        return reply.code(400).send({ error: "Wskaż towar — ze skanu albo z listy." });
      }
      /* Rodzaj koszyka z ciała, bo operator ma przy biurku dwa pudła: zwroty
         i odpad. Wartość spoza pary jest odmową, nie cichym „zwroty": złom
         wpuszczony na regał zwrotów wróciłby do sprzedaży. */
      const rodzaj = req.body?.rodzaj ?? "zwroty";
      if (rodzaj !== "zwroty" && rodzaj !== "odpad") {
        return reply.code(400).send({ error: "Koszyk jest albo zwrotów, albo odpadu." });
      }
      try {
        return dolozTowar(db(), twId, Number(req.body?.ilosc ?? 1), kto(), new Date(),
          rodzaj, req.body?.koszId ?? null);
      } catch (e) {
        /* Wybór pudła wraca STRUKTURALNIE, tak samo jak przy ocenie: skan bez
           wskazania celu przy kilku otwartych pudłach ma narysować przyciski
           z kodami, a nie komunikat do przepisania. */
        if (e instanceof WyborKoszyka) {
          return reply.code(409).send({ error: e.message, kosze: e.kosze });
        }
        return reply.code(409).send({ error: (e as Error).message });
      }
    });

  /* ── Koszyk zakładany WPROST ─────────────────────────────────
     Zgłoszenie właściciela: „potrzebuję tworzenia koszy zwrotowych i dodawania
     produktów do nich jako oddzielna opcja". Do tego wydania koszyk powstawał
     wyłącznie jako SKUTEK UBOCZNY pierwszego dołożenia — oceny „na stan" albo
     skanu w karcie zwrotu. Agent, który stawia przy biurku pusty karton, zanim
     otworzy pierwszą paczkę, nie miał czym go zgłosić.

     Obie trasy są ZAPISEM do naszej bazy i do niczyjej więcej: koszyk nie jest
     dokumentem, dopóki się go nie zamknie. Bramka ta sama co przy ocenie —
     samo `odmowa()`, bo to codzienna praca biura nad własnym magazynem. */
  app.post<{ Body: { rodzaj?: string } }>(
    "/api/obsluga/zwroty/kosz/nowy", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const rodzaj = req.body?.rodzaj ?? "zwroty";
      if (rodzaj !== "zwroty" && rodzaj !== "odpad") {
        return reply.code(400).send({ error: "Koszyk jest albo zwrotów, albo odpadu." });
      }
      try {
        return { kosz: zalozKoszyk(db(), kto(), new Date(), rodzaj) };
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

  app.post<{ Body: { koszId?: number } }>(
    "/api/obsluga/zwroty/kosz/usun", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const id = Number(req.body?.koszId);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ error: "Wskaż koszyk, który mam usunąć." });
      }
      try {
        return usunKoszyk(db(), id, kto());
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

  app.post<{ Body: { pozycjaId?: number } }>(
    "/api/obsluga/zwroty/kosz/towar/zdejmij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const id = Number(req.body?.pozycjaId);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ error: "Wskaż pozycję, którą mam zdjąć." });
      }
      try {
        return zdejmijTowar(db(), id, kto());
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

  app.post<{ Body: { koszId?: number } }>(
    "/api/obsluga/zwroty/kosz/zamknij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const id = Number(req.body?.koszId);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ error: "Podaj koszyk, który mam zamknąć." });
      }
      try {
        return zamknijKosz(db(), id, kto());
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });

  /* WYPUSZCZENIE MM MIMO BRAKUJĄCYCH KOREKT. Decyzja właściciela:
     „dodaj opcję sforsowania zamknięcia koszyka, nawet jeśli nie ma wszystkich
     ZW". Bramka korekt zostaje domyślna — to jest wyjście awaryjne obok
     niej, nie jej zdjęcie.

     OSOBNA TRASA, nie flaga przy `zamknij`. Flaga w ciele robi z wyjątku
     wariant zwykłej czynności: jedno pole więcej w żądaniu, które łatwo
     ustawić przez pomyłkę i którego nie widać w dzienniku żądań. Osobny adres
     jest widoczny w kodzie panelu, w logu i w tej liście tras — a ta decyzja
     ma być widoczna, bo płaci za nią magazyn.

     Bramka roli ta sama co przy zamykaniu, bez `autoryzuj()`: to przesunięcie
     między własnymi magazynami, jak zamknięcie koszyka. Nic nie opuszcza
     firmy i nic nie rusza cudzych pieniędzy. */
  app.post<{ Body: { koszId?: number } }>(
    "/api/obsluga/zwroty/kosz/mm-mimo-korekt", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const id = Number(req.body?.koszId);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ error: "Podaj koszyk, dla którego mam wystawić MM." });
      }
      try {
        return wypuscMmMimoKorekt(db(), id, kto());
      } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    });
}
