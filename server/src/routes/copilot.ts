import type { FastifyInstance, FastifyReply } from "fastify";
import { sesjaZadania, subiekt } from "../context.js";
import { db } from "../db/db.js";
import { config } from "../config.js";
import {
  poprawKlasyfikacje, pomiarCopilota, sklasyfikujRozmowy,
} from "../services/copilot-klasyfikacja.js";
import {
  nadawcaPytaniaAnthropic, nadawcaSzkicuAnthropic,
} from "../adapters/copilot.anthropic.js";
import { modelKlasyfikatora, nadawcaKlasyfikacji } from "../adapters/copilot.klasyfikator.js";
import { wymianyRozmowy, zadajPytanie } from "../services/copilot-pytania.js";
import { czekajaNaSzkic, zlecSzkicPoRozpoznaniu } from "../services/copilot-szkic-po-rozpoznaniu.js";
import { zapiszPropozycje } from "../services/przeplyw-kategorii.js";
import { ocenSzkic, ulozSzkic } from "../services/copilot-szkic.js";
import {
  BladKluczaCopilota, BladLacznosciCopilota, BladLimituCopilota,
  BladOdpowiedziCopilota, BladPrzeciazeniaCopilota,
} from "../adapters/copilot.js";
import { ROLE_BIUROWE } from "../services/users.js";
import { BladUwagi, zapiszUwage } from "../services/uwagi-agenta.js";

/* ── Trasy Copilota (§14, etap F) ────────────────────────────────────────────
   SZEŚĆ TRAS ZAPISU i to jest umowa pilnowana testem: partia klasyfikacji,
   etykieta człowieka o jej kategorii (do 22 września 2026 werdykt
   „trafna/nietrafna"), szkic odpowiedzi (0.231.0), werdykt o szkicu,
   dopytanie i uwaga dla agenta. Werdykty wyglądają na drobiazg, a bez nich nie da się
   policzyć, CZY Copilot jest dobry — czyli nie da się podjąć decyzji
   „zejdź na tańszy model", dla której cały pomiar powstał.

   Dopytanie: agent pyta o szkic albo każe go zmienić, a model odpowiada
   JEMU notką i, przy poleceniu, oddaje nową wersję tekstu z pola. Osobna od
   trasy szkicu, choć obie wołają model o tej samej rozmowie. Notka jest
   tekstem DLA AGENTA i celowo nie ma sit, żeby umiała powiedzieć „tego
   numeru u nas nie ma". Nowa wersja idzie przez te same sita co szkic,
   ale zostaje w polu agenta i nie rusza propozycji Copilota, na której stoi
   automat wysyłki. Wspólna trasa musiałaby zapisać wynik w jednym z tych
   dwóch miejsc, a każde jest złe dla drugiego zadania.

   Szkic dostał WŁASNĄ trasę, choć 0.191.0 obiecywało przycisk w rozmowie bez
   nowej trasy: tamta obietnica dotyczyła klasyfikacji jednej rozmowy (lista
   z jednym identyfikatorem). Szkic to inne ZADANIE księgi, inny nadawca
   i inna odpowiedź — upychanie go w trasę partii byłoby drugą prawdą o tym,
   co ta trasa robi.

   Bramka roli stoi też na ODCZYCIE, tak jak w skrzynce: rozmowy z klientami to
   dane biura, a nie hali.

   Bez `autoryzuj()`: to jest zwykła praca biura. Rabat i zwrot pieniędzy
   dostały wpis `privileged`, bo ruszają cudze pieniądze na zewnątrz; tutaj
   wydajemy WŁASNE, a ślad kto i ile wydał niesie księga `copilot_wywolanie`
   razem z `przez_user_id`.                                                   */

const BIURO = ROLE_BIUROWE;

/**
 * Ciało dopytania ze zdjęciami agenta. OSOBNY limit dla tej jednej trasy,
 * a globalne 6 MiB zostaje dla reszty. Zdjęcia jadą base64 w JSON, które
 * rozdyma bajty o jedną trzecią: sufit żądania to 20 MB surowych
 * (`SUFIT_ZDJEC.lacznie`), czyli około 26,7 MB po kodowaniu. Do tego
 * miniatury i tekst. Bez tego limitu już jedno zdjęcie z telefonu odpadałoby
 * kodem 413, zanim serwis zdążyłby powiedzieć agentowi zdaniem, czemu.
 */
const LIMIT_CIALA_PYTANIA = 30 * 1024 * 1024;

function odmowa(reply: FastifyReply) {
  const s = sesjaZadania();
  if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
  if (!BIURO.includes(s.user.role)) {
    return reply.code(403).send({ error: "Copilota obsługuje biuro" });
  }
  return null;
}

const kto = () => {
  const u = sesjaZadania()!.user;
  return { id: u.userId, name: u.name };
};

/** Jedno zdanie o tym, dlaczego przycisku nie ma. Pisze je SERWER. */
/**
 * Szkic zaraz po rozpoznaniu — W TLE, bo partia ma do
 * dwudziestu rozmów po kilka sekund każda. Oddaje, ile szkiców zlecono, żeby
 * panel mógł powiedzieć „układam szkic" zamiast milczeć. Wyłączony Copilot
 * i przełącznik w `wertis.env` nie zlecają niczego — testy tras nie mają
 * prawa wołać dostawcy modelu w tle.
 */
function szkicPoRozpoznaniu(ids: number[]): number {
  /* Propozycje przepływu od razu, także bez szkiców: „pilne" i „krok" nie
     czekają na szkic. „wyslij" dopisze droga szkicu, gdy go ułoży. */
  zapiszPropozycje(db(), ids);
  if (!config.copilot.szkicPoRozpoznaniu || czemuWylaczony() !== null) return 0;
  const czekaja = czekajaNaSzkic(db(), ids);
  if (czekaja.length > 0) void zlecSzkicPoRozpoznaniu(czekaja);
  return czekaja.length;
}

function czemuWylaczony(): string | null {
  if (config.copilot.mode === "off") {
    return "Copilot jest wyłączony. Włącz go w wertis.env (COPILOT_MODE=anthropic).";
  }
  if (!config.copilot.klucz) {
    return "Copilot nie ma klucza. Ustaw ANTHROPIC_API_KEY w wertis.env i zrestartuj usługę.";
  }
  return null;
}

export async function copilotRoutes(app: FastifyInstance) {
  /* Stan dla ekranu: czy da się kliknąć i ile to bierze naraz. Czysty odczyt —
     „zero zapisu przy patrzeniu" nie ma tu wyjątku. */
  app.get("/api/obsluga/copilot", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return {
      wlaczony: czemuWylaczony() === null,
      powod: czemuWylaczony(),
      model: config.copilot.model,
      /* Osobny model klasyfikacji — bez niego ekran nie
         miałby jak powiedzieć, że etykieta i szkic idą różnymi modelami. */
      modelKlasyfikacji: modelKlasyfikatora(),
      maxPartia: config.copilot.maxPartia,
      /* Czy automat sam rozpoznaje i układa. Panel chowa
         po tym ręczne „Rozpoznaj" do roli ponowienia: przycisk, który robi to
         samo co takt, uczyłby płacić dwa razy za jedną etykietę. */
      autoKlasyfikacja: config.copilot.autoKlasyfikacja,
      autoSzkic: config.copilot.autoSzkic,
      szkicPoRozpoznaniu: config.copilot.szkicPoRozpoznaniu,
    };
  });

  /* Pomiar siedzi ZA ZĘBATKĄ: ekran pracy niesie to, co woła
     o reakcję, a diagnostyka mieszka w ustawieniach. */
  app.get("/api/obsluga/copilot/pomiar", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return pomiarCopilota(db());
  });

  /**
   * Rozpoznanie kategorii dla PODANYCH rozmów.
   *
   * Ciało niesie listę identyfikatorów, a nie liczbę: panel ma przed sobą
   * wiersze kolejki i wie, które są nierozpoznane w oglądanym kubełku.
   * Dzięki temu przyszły przycisk w pojedynczej rozmowie wyśle jeden
   * identyfikator — bez nowej trasy i bez podnoszenia licznika tras zapisu.
   */
  app.post<{ Body: { rozmowyId?: number[] } }>(
    "/api/obsluga/copilot/klasyfikacja", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const powod = czemuWylaczony();
      /* Wyłączony Copilot odpowiada 400 ze zdaniem, a nie 500 z wywrotki
         w adapterze — i nie wychodzi przy tym do sieci ani razu. */
      if (powod) return reply.code(400).send({ error: powod });
      const ids = (req.body?.rozmowyId ?? []).map(Number).filter(Number.isInteger);
      if (ids.length === 0) {
        return reply.code(400).send({ error: "Nie podano rozmów do rozpoznania" });
      }
      if (ids.length > config.copilot.maxPartia) {
        return reply.code(400).send({
          error: `Jedno kliknięcie bierze najwyżej ${config.copilot.maxPartia} rozmów ` +
            "(COPILOT_MAX_PARTIA). To jest hamulec na wydatek, nie limit ekranu.",
        });
      }

      /* Partia przerwana limitem oddaje 200 z wypełnionym `przerwane`, NIE
         błąd: część rozmów została rozpoznana i zapłacona, a kod błędu kazałby
         ekranowi wyrzucić wynik, za który już zapłaciliśmy. */
      /* `ponowNieudane`: kliknięcie człowieka to jawne ponowienie decyzji
         FAILED i tworzy jej nową wersję. Takt tego nie robi — patrz serwis. */
      const wynik = await sklasyfikujRozmowy(db(), ids, { ...kto(), zrodlo: "klik" }, nadawcaKlasyfikacji, new Date(),
        { ponowNieudane: true });
      return { ...wynik, szkicow: szkicPoRozpoznaniu(ids) };
    });

  /**
   * Etykieta człowieka: potwierdzenie albo poprawka kategorii (22 września
   * 2026). Zastępuje werdykt „trafna/nietrafna" i zajmuje JEGO miejsce
   * w umowie tras — licznik zapisu się nie zmienia. Tamten werdykt mówił, że
   * model się pomylił, ale nie jak powinno być, więc czułości żadnej kategorii
   * nie dało się z niego policzyć.
   */
  app.post<{ Params: { id: string }; Body: { kategoria?: string; powod?: string } }>(
    "/api/obsluga/copilot/klasyfikacja/:id/korekta", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        const wynik = poprawKlasyfikacje(db(), Number(req.params.id), String(req.body?.kategoria ?? ""),
          req.body?.powod ?? null, kto());
        /* Poprawka kategorii to nowa decyzja — szkic pod starą przestaje
           pasować i układa się od nowa, pod kategorię człowieka. */
        return { ...wynik, szkicow: szkicPoRozpoznaniu([Number(req.params.id)]) };
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /**
   * Szkic odpowiedzi z faktów (§14.6). Jedna rozmowa na kliknięcie — agent
   * prosi o pracę dla siebie, więc bez potwierdzenia kosztu (inaczej niż
   * partia nad kolejką, która była kroplówką). Koszt wraca w odpowiedzi.
   */
  app.post<{ Body: { rozmowaId?: number } }>("/api/obsluga/copilot/szkic", async (req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const powod = czemuWylaczony();
    if (powod) return reply.code(400).send({ error: powod });
    const rozmowaId = Number(req.body?.rozmowaId);
    if (!Number.isInteger(rozmowaId)) return reply.code(400).send({ error: "Nie podano rozmowy" });
    try {
      return { szkic: await ulozSzkic(rozmowaId, { ...kto(), zrodlo: "klik" }, nadawcaSzkicuAnthropic, subiekt) };
    } catch (e) {
      /* Odmowa dostawcy albo szkic odrzucony przez sprawdzenie — 502 ze
         ZDANIEM dla człowieka; ślad poszedł do księgi. Reszta to nasze 400
         (rozmowa bez wiadomości, zły identyfikator). */
      const dostawcy = e instanceof BladLimituCopilota || e instanceof BladKluczaCopilota
        || e instanceof BladPrzeciazeniaCopilota || e instanceof BladLacznosciCopilota
        || e instanceof BladOdpowiedziCopilota;
      return reply.code(dostawcy ? 502 : 400).send({ error: (e as Error).message });
    }
  });

  /* Wymiany dopytania dla rozmowy. Czysty odczyt — „zero zapisu przy
     patrzeniu" nie ma tu wyjątku, tak samo jak przy stanie Copilota. */
  app.get<{ Params: { id: string } }>(
    "/api/obsluga/copilot/pytania/:id", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      return wymianyRozmowy(Number(req.params.id));
    });

  /**
   * Dopytanie o szkic albo polecenie zmiany. Jedno na kliknięcie: notka dla
   * agenta i, gdy agent o to prosi, nowa wersja tekstu z pola po sitach
   * szkicu. `szkic` to tekst, który agent ma teraz w polu; puste pole znaczy
   * „poprawiaj szkic Copilota". Kliknięcie jest hamulcem samo w sobie, jak
   * przy szkicu; sufit pytań na rozmowę chroni przed pętlą, nie przed wydatkiem.
   *
   * `zdjecia` to obrazy z ręki agenta, base64 w JSON. Kształt i bramkę
   * sprawdza serwis (`przyjmijZdjeciaAgenta`), bo tam stoją sufity.
   */
  app.post<{ Body: { rozmowaId?: number; pytanie?: string; szkic?: string; zdjecia?: unknown } }>(
    "/api/obsluga/copilot/pytanie", { bodyLimit: LIMIT_CIALA_PYTANIA }, async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const powod = czemuWylaczony();
      if (powod) return reply.code(400).send({ error: powod });
      const rozmowaId = Number(req.body?.rozmowaId);
      if (!Number.isInteger(rozmowaId)) return reply.code(400).send({ error: "Nie podano rozmowy" });
      const szkic = req.body?.szkic;
      try {
        return {
          wymiana: await zadajPytanie(
            rozmowaId, String(req.body?.pytanie ?? ""), kto(), nadawcaPytaniaAnthropic, subiekt,
            { szkic: typeof szkic === "string" ? szkic : null, zdjecia: req.body?.zdjecia }),
        };
      } catch (e) {
        const dostawcy = e instanceof BladLimituCopilota || e instanceof BladKluczaCopilota
          || e instanceof BladPrzeciazeniaCopilota || e instanceof BladLacznosciCopilota
          || e instanceof BladOdpowiedziCopilota;
        return reply.code(dostawcy ? 502 : 400).send({ error: (e as Error).message });
      }
    });

  /** Werdykt agenta o szkicu: wstawił, zastąpił, odrzucił. To jest miernik. */
  app.post<{ Params: { id: string }; Body: { ocena?: string } }>(
    "/api/obsluga/copilot/szkic/:id/ocena", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return ocenSzkic(Number(req.params.id), req.body?.ocena ?? "", kto());
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    });

  /* UWAGA DLA AGENTA: co w szkicu było nie tak i dlaczego. Ocena wyżej mówi
     CZY szkic się nadał; ta mówi, czego agent ma się nauczyć, i wraca do
     kolejnych szkiców kategorii jako lekcja (`services/uwagi-agenta.ts`). */
  app.post<{ Params: { id: string }; Body: { tagi?: unknown; komentarz?: unknown } }>(
    "/api/obsluga/copilot/szkic/:id/uwaga", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return { uwaga: zapiszUwage(db(), Number(req.params.id), req.body ?? {}, kto()) };
      } catch (e) {
        if (e instanceof BladUwagi) return reply.code(400).send({ error: e.message });
        throw e;
      }
    });
}
