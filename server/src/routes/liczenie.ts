import type { FastifyInstance, FastifyReply } from "fastify";
import { sesjaZadania } from "../context.js";
import { ROLE_BIUROWE } from "../services/users.js";
import { listaDoLiczenia, listaRegalu, rozliczRoznice, rozniceLiczenia, zapiszLiczenie, zlecPrzeliczenie } from "../services/liczenie.js";

/* Liczenie cykliczne. Liczy hala i biuro (kierownik też bywa przy półce),
   więc lista i zapis nie bramkują roli. Rozstrzyga wyłącznie biuro. */
const blad = (reply: FastifyReply, e: unknown) => reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
const odmowa = (reply: FastifyReply) => reply.code(403).send({ error: "Różnice z liczenia rozstrzyga biuro" });

export async function liczenieRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { limit?: string } }>("/api/liczenie/lista", async (req) => {
    const s = sesjaZadania()!;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    return { pozycje: listaDoLiczenia({ limit: Number.isFinite(limit) ? limit : undefined, userId: s.user.userId }) };
  });

  app.get<{ Params: { kod: string } }>("/api/liczenie/regal/:kod", async (req, reply) => {
    /* Fastify dekoduje parametr ścieżki sam; drugie dekodowanie psułoby kod z „%”. */
    try { return listaRegalu(req.params.kod); } catch (e) { return blad(reply, e); }
  });

  app.post<{ Body: { twId?: number; ilosc?: number; zadanieId?: number | null; lokalizacja?: string | null } }>("/api/liczenie", async (req, reply) => {
    const s = sesjaZadania()!;
    try {
      return zapiszLiczenie({ twId: Number(req.body?.twId), ilosc: req.body?.ilosc as number, zadanieId: req.body?.zadanieId ?? null,
        lokalizacja: req.body?.lokalizacja ?? null },
        { id: s.user.userId, name: s.user.name });
    } catch (e) { return blad(reply, e); }
  });

  app.get("/api/liczenie/roznice", async (_req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    return rozniceLiczenia();
  });

  app.post<{ Params: { id: string }; Body: { uwaga?: string } }>("/api/liczenie/:id/rozlicz", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try {
      rozliczRoznice(Number(req.params.id), req.body?.uwaga ?? "", { id: s.user.userId, name: s.user.name });
      return { ok: true };
    } catch (e) { return blad(reply, e); }
  });

  app.post<{ Params: { id: string } }>("/api/liczenie/:id/przelicz", async (req, reply) => {
    const s = sesjaZadania()!;
    if (!ROLE_BIUROWE.includes(s.user.role)) return odmowa(reply);
    try {
      return { zadanie: zlecPrzeliczenie(Number(req.params.id), { id: s.user.userId, name: s.user.name }) };
    } catch (e) { return blad(reply, e); }
  });
}
