import type { FastifyReply } from "fastify";
import { sesjaZadania } from "../context.js";
import { ZwrotConflict } from "../services/zwrot-zapis.js";
import { ROLE_BIUROWE } from "../services/users.js";

/* ── Bramka i odpowiedzi wspólne dla tras zwrotów ──────────────────
   Bramka roli stoi na KAŻDEJ trasie, także na odczycie — tak samo jak przy
   skrzynce. Zwrot niesie numer zamówienia i nazwisko sprawy klienta; to są
   dane biura, nie hali.                                                     */

const BIURO = ROLE_BIUROWE;

export function odmowa(reply: FastifyReply) {
  const s = sesjaZadania();
  if (!s) return reply.code(401).send({ error: "Brak sesji — zaloguj się" });
  if (!BIURO.includes(s.user.role)) {
    return reply.code(403).send({ error: "Zwroty prowadzi biuro" });
  }
  return null;
}

/* Konflikt wersji dostaje 409 i SZCZEGÓŁY, tak samo jak przy rozmowie:
   panel ma narysować „inny agent zdążył pierwszy", a nie gołe „błąd". */
export const konflikt = (reply: FastifyReply, e: unknown) => e instanceof ZwrotConflict
  ? reply.code(409).send({ error: e.message, ...e.szczegoly })
  : reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });

export const kto = () => {
  const s = sesjaZadania()!;
  return { id: s.user.userId, name: s.user.name };
};
