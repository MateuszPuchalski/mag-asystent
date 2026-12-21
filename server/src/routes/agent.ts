import type { FastifyInstance, FastifyReply } from "fastify";
import { sesjaZadania } from "../context.js";
import { db } from "../db/db.js";
import { ROLE_BIUROWE } from "../services/users.js";
import { ustawieniaAgenta } from "../services/ustawienia-agenta.js";
import { BladUwagi, usunLekcje } from "../services/uwagi-agenta.js";

/* ── Ustawienia agenta obsługi ───────────────────────────────────────────────
   Odczyt dla biura: kto odpowiada, granice, styl i lekcje widzi każdy, kto
   pracuje w skrzynce, bo to tłumaczy, czemu automat zrobił to, co zrobił.
   Zmienia administrator, przez trasę konfiguracji (`konfiguracja.ts`).

   Lekcję usuwa biuro, bez `autoryzuj`: lekcja to uwaga biura, a jej
   usunięcie to zwykły zapis ze śladem w dzienniku, nie operacja
   uprzywilejowana.                                                          */

function odmowa(reply: FastifyReply) {
  const s = sesjaZadania();
  if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
  if (!ROLE_BIUROWE.includes(s.user.role)) {
    return reply.code(403).send({ error: "Ustawienia agenta ogląda biuro" });
  }
  return null;
}

export async function agentRoutes(app: FastifyInstance) {
  app.get("/api/obsluga/agent", async (_req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    return ustawieniaAgenta(db());
  });

  app.delete<{ Params: { id: string } }>("/api/obsluga/agent/lekcje/:id", async (req, reply) => {
    const nie = odmowa(reply);
    if (nie) return nie;
    const u = sesjaZadania()!.user;
    try {
      usunLekcje(db(), Number(req.params.id), { id: u.userId, name: u.name });
      return { ok: true };
    } catch (e) {
      if (e instanceof BladUwagi) return reply.code(404).send({ error: e.message });
      throw e;
    }
  });
}
