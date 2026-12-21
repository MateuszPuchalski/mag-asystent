import type { DatabaseSync } from "node:sqlite";

/**
 * Imię do dziennika bierzemy z konta, nie z parametru: tekst z nagłówka
 * dawałby literówki i warianty tej samej osoby w audycie.
 */
export function imieAutora(database: DatabaseSync, userId: number): string {
  const u = database.prepare("SELECT name FROM app_user WHERE user_id=?").get(userId) as
    { name: string } | undefined;
  return u?.name ?? `konto ${userId}`;
}

export class ConversationConflict extends Error {
  constructor(message: string, public readonly details: Record<string, unknown>) { super(message); }
}
