import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { autorOperacji, sesjaZadania, userOf } from "../context.js";
import {
  getDelivery, listDocuments, numerDostawcyDlaRoli, openDelivery,
} from "../services/delivery.js";
import { korygujIlosc, putawayLine } from "../services/dostawa-odkladanie.js";
import {
  podgladZakonczenia, zakonczDostawe, type LosNietknietych,
} from "../services/dostawa-zakonczenie.js";
import { resolveScan } from "../services/dostawa-skan.js";
import { odpowiedzNaNotatke } from "../services/notatki.js";
import { cofnijOdlozenie, otworzPonownie, zmienPolke } from "../services/cofanie-dostawy.js";
import type { LocApplyAction } from "../types.js";

/* ── Rozkładanie faktur zakupu (redesign v2.0) ───────────────────────────────
   Ścieżka codzienna: dokument → skan towaru → skan lokalizacji. Zapis wyłącznie
   `set_location` (D1), zero dokumentów. Dotyczy też kontenerów z MGP — po nich
   zostaje jeszcze przesunięcie stanu (`POST /api/przesuniecie`).             */

export async function deliveryRoutes(app: FastifyInstance) {
  /**
   * Lista dostaw z postępem; dokumenty w buforze też (D1).
   *
   * Okno bierze się z `DOK_DNI_WSTECZ`, a nie z zaszytej czternastki. Zaszyta
   * była do sierpnia 2026 i czyniła to ustawienie martwym w połowie: import
   * respektował je, lista nie — więc `DOK_DNI_WSTECZ=30` nie pokazywało ani
   * jednego dokumentu więcej.
   *
   * `dniWstecz` jedzie w odpowiedzi, bo nagłówek na kolektorze tę liczbę
   * pokazuje. Wcześniej miał ją wpisaną w kodzie i był trzecim miejscem, gdzie
   * ta sama czternastka mogła się rozjechać.
   */
  app.get("/api/delivery/documents", async () => {
    const rola = sesjaZadania()?.user.role;
    return {
      documents: listDocuments(config.mssql.dokDniWstecz).map((d) => numerDostawcyDlaRoli(d, rola)),
      dniWstecz: config.mssql.dokDniWstecz,
    };
  });

  /** Otwórz/wznów rozkładanie dokumentu — snapshot pozycji w chwili otwarcia. */
  app.post<{ Params: { dokId: string } }>("/api/delivery/documents/:dokId/open", async (req, reply) => {
    try {
      return { deliveryId: openDelivery(Number(req.params.dokId), userOf(req)) };
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : "Błąd otwarcia" });
    }
  });

  /** Widok dostawy: linie posortowane po lokalizacji, BEZ LOK na końcu. */
  app.get<{ Params: { id: string } }>("/api/delivery/:id", async (req, reply) => {
    const d = getDelivery(Number(req.params.id));
    if (!d) return reply.code(404).send({ error: "Brak dostawy" });
    return d;
  });

  /** Skan towaru → linia / kolizja EAN / spoza dokumentu / nieznany (D7). */
  app.post<{ Params: { id: string }; Body: { code: string } }>(
    "/api/delivery/:id/scan",
    async (req, reply) => {
      const code = (req.body?.code ?? "").trim();
      if (!code) return reply.code(400).send({ error: "Pusty kod" });
      return resolveScan(Number(req.params.id), code, userOf(req));
    }
  );

  /**
   * Odłożenie linii: skan lokalizacji obowiązkowy (D3). Bez MM.
   * `locAction` rozstrzyga rozjazd (§4.3): 'replace' = towar przeniesiony,
   * 'add' = druga lokalizacja tego samego towaru. Decyduje magazynier w dialogu,
   * a nie serwer — z samego skanu nie da się odróżnić tych dwóch sytuacji.
   */
  app.post<{
    Params: { id: string; lineId: string };
    Body: { location: string; qty?: number; locAction?: LocApplyAction; recznie?: boolean };
  }>(
    "/api/delivery/:id/lines/:lineId/putaway",
    async (req, reply) => {
      const { location, qty, locAction, recznie } = req.body ?? ({} as { location?: string });
      if (!location) return reply.code(400).send({ error: "Brak kodu lokalizacji" });
      if (locAction && locAction !== "add" && locAction !== "replace") {
        return reply.code(400).send({ error: `Nieznana akcja lokalizacji: ${locAction}` });
      }
      /* Autor z chwili WYKONANIA, nie wysyłki: odłożenie buforowane offline
         dojeżdża po powrocie sieci, czasem po zmianie osoby przy kolektorze —
         `x-buffered-user` niesie wtedy konto tego, kto naprawdę odłożył. */
      const autor = autorOperacji(req);
      const r = putawayLine(Number(req.params.lineId), location, autor.nazwa, {
        qty,
        locAction,
        recznie,
      });
      // uwaga: lock zwalnia sam putawayLine — tu tylko odpowiedź
      if ("error" in r) return reply.code(r.status ?? 400).send({ error: r.error, kod: r.kod });
      return r;
    }
  );

  /**
   * Korekta ilości odłożonej na pozycji.
   *
   * Bez bramki roli: to poprawianie WŁASNEJ pomyłki w liczeniu, zanim faktura
   * zostanie zamknięta — nie orzeczenie o niczym i nie zapis do Subiekta.
   * Każda zmiana idzie do `events` z nazwiskiem i obiema liczbami.
   */
  app.post<{ Params: { lineId: string }; Body: { qty?: number } }>(
    "/api/delivery/:id/lines/:lineId/korekta",
    async (req, reply) => {
      const r = korygujIlosc(Number(req.params.lineId), Number(req.body?.qty), userOf(req));
      if ("error" in r) return reply.code(400).send(r);
      return r;
    }
  );

  /* ── Drogi powrotu z pomyłki (patrz `services/cofanie-dostawy.ts`) ──────────
     Bez bramki roli, jak korekta ilości: to poprawianie własnej pracy, a nie
     orzeczenie o niczym. Każda droga zostawia zdarzenie z nazwiskiem.
     Dwie pierwsze są BEZ CIAŁA — kolektor wysyła je bez typu treści. */

  /** Cofnij ostatnie odłożenie pozycji; otwiera dostawę, jeśli je domknęło. */
  app.post<{ Params: { id: string; lineId: string } }>(
    "/api/delivery/:id/lines/:lineId/cofnij",
    async (req, reply) => {
      const r = cofnijOdlozenie(Number(req.params.lineId), userOf(req));
      if ("error" in r) return reply.code(r.status ?? 400).send({ error: r.error });
      /* Pozycja po cofnięciu jedzie w odpowiedzi. Następny ruch człowieka to
         skan właściwej półki, więc kolektor otwiera ją od razu — bez drugiego
         skanu towaru, który przy powtórzonym towarze trafiłby w inny wiersz. */
      const line = getDelivery(Number(req.params.id))?.lines.find(
        (l) => l.id === Number(req.params.lineId)
      );
      return { ...r, line: line ?? null };
    }
  );

  /** Otwórz zamkniętą dostawę z powrotem — w dniu zamknięcia. */
  app.post<{ Params: { id: string } }>(
    "/api/delivery/:id/otworz-ponownie",
    async (req, reply) => {
      const r = otworzPonownie(Number(req.params.id), userOf(req));
      if ("error" in r) return reply.code(r.status ?? 400).send({ error: r.error });
      return r;
    }
  );

  /** Przenieś adres ostatniego odłożenia na właściwą półkę. */
  app.post<{ Params: { id: string; lineId: string }; Body: { location?: string; recznie?: boolean } }>(
    "/api/delivery/:id/lines/:lineId/polka",
    async (req, reply) => {
      const location = req.body?.location;
      if (!location) return reply.code(400).send({ error: "Brak kodu lokalizacji" });
      const r = zmienPolke(Number(req.params.lineId), location, userOf(req), {
        recznie: req.body?.recznie === true,
      });
      if ("error" in r) return reply.code(r.status ?? 400).send({ error: r.error });
      return r;
    }
  );

  /**
   * Odpowiedź na notatkę biura — jedyna droga zdjęcia blokady z dostawy.
   *
   * Siedzi przy trasach kolektora, bo odpowiada CZŁOWIEK PRZY PALECIE: to on
   * sprawdza, czy dosłali. Biuro pyta, hala odpowiada — i dlatego pisanie
   * notatki jest pod `/api/biuro`, a odpowiadanie tutaj.
   */
  app.post<{ Params: { noteId: string }; Body: { odpowiedz?: string } }>(
    "/api/delivery/notatki/:noteId/odpowiedz",
    async (req, reply) => {
      const r = odpowiedzNaNotatke(
        Number(req.params.noteId),
        req.body?.odpowiedz ?? "",
        userOf(req)
      );
      if ("error" in r) return reply.code(400).send(r);
      return r;
    }
  );

  /**
   * Podgląd zakończenia — co powstanie, gdyby zakończyć TERAZ. Czysty odczyt.
   *
   * Osobna trasa, bo kolektor pokazuje to człowiekowi PRZED zapisem: zgłoszenie
   * do dostawcy nie ma prawa powstać z przycisku, którego skutku nikt nie
   * widział.
   */
  app.get<{ Params: { id: string } }>(
    "/api/delivery/:id/zakonczenie",
    async (req) => podgladZakonczenia(Number(req.params.id))
  );

  /**
   * Zakończenie dostawy: braki ilościowe → wyjątki „zła ilość", nietknięte →
   * pominięte. Bez bramki roli — to jest czynność magazyniera przy palecie,
   * a nie orzeczenie o pracy, której nie było (tamto siedzi pod `/biuro`).
   */
  app.post<{ Params: { id: string }; Body: { nietkniete?: LosNietknietych } }>(
    "/api/delivery/:id/zakoncz",
    async (req, reply) => {
      // `nietkniete` obowiązkowe, gdy są pozycje nietknięte — patrz `zakonczDostawe`
      const r = zakonczDostawe(Number(req.params.id), userOf(req), {
        nietkniete: req.body?.nietkniete ?? null,
      });
      if ("error" in r) return reply.code(400).send(r);
      return r;
    }
  );
}
