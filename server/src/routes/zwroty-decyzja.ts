import type { FastifyInstance } from "fastify";
import { db } from "../db/db.js";
import { cofnijKorekte, cofnijKwote, zapiszKorekte, zapiszKwote } from "../services/zwrot-kwota.js";
import { cofnijWerdykt, rozstrzygnijZwrot } from "../services/zwrot-decyzja.js";
import { konflikt, kto, odmowa } from "./zwroty-bramka.js";

/* Werdykt zwrotu, jego kwota i numer korekty. Każdy zapis ma tu swoje cofnięcie. */
export async function zwrotyDecyzjaRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string }; Body: { decyzja?: string; powod?: string; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/werdykt", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const d = req.body?.decyzja;
      if (d !== "przyjety" && d !== "odrzucony") {
        return reply.code(400).send({ error: "Werdykt to `przyjety` albo `odrzucony`." });
      }
      try {
        return rozstrzygnijZwrot(db(), Number(req.params.id), d,
          req.body?.powod ?? null, Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Cofnięcie PRZYJĘCIA. Osobna trasa, nie `werdykt` z pustą
     decyzją: ta przyjmuje wyłącznie dwie wartości i ma tak zostać, żeby
     literówka w ciele nie wyzerowała werdyktu po cichu. Bramki — odmowa,
     oddane pieniądze, ustawione oceny — zna serwis, nie trasa. */
  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/werdykt/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return cofnijWerdykt(db(), Number(req.params.id), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Panel przysyła ZAZNACZENIE, nie kwotę. §25a.3: liczy serwer, panel niczego
     nie zgaduje — inaczej dałoby się zapisać dowolną liczbę z pominięciem
     ekranu, a to są cudze pieniądze. */
  app.post<{ Params: { id: string }; Body: { pozycjeIds?: number[]; dostawa?: boolean; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/kwota", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      const ids = req.body?.pozycjeIds;
      if (!Array.isArray(ids) || ids.some((i) => !Number.isInteger(i))) {
        return reply.code(400).send({ error: "`pozycjeIds` to lista identyfikatorów pozycji." });
      }
      try {
        return zapiszKwote(db(), Number(req.params.id),
          { pozycjeIds: ids, dostawa: req.body?.dostawa === true },
          Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Numer korekty PRZEPISUJE człowiek z Subiekta, więc pomyłka jest tu
     zdarzeniem normalnym — stąd druga trasa, cofająca (§25a.5). */
  app.post<{ Params: { id: string }; Body: { numer?: string; wersja?: number } }>(
    "/api/obsluga/zwroty/:id/korekta", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return zapiszKorekte(db(), Number(req.params.id), req.body?.numer ?? "",
          Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  /* Cofnięcie kwoty stoi za samym `odmowa()`, bez `autoryzuj()` — to ta sama
     praca biura co jej zapis, a nic nie opuszcza firmy. Bramki, które są tu
     naprawdę potrzebne (oddane pieniądze, zapisana korekta), pilnuje serwis:
     zna stan zwrotu, a trasa go nie zna. */
  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/kwota/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return cofnijKwote(db(), Number(req.params.id), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });

  app.post<{ Params: { id: string }; Body: { wersja?: number } }>(
    "/api/obsluga/zwroty/:id/korekta/cofnij", async (req, reply) => {
      const nie = odmowa(reply);
      if (nie) return nie;
      try {
        return cofnijKorekte(db(), Number(req.params.id), Number(req.body?.wersja), kto());
      } catch (e) { return konflikt(reply, e); }
    });
}
