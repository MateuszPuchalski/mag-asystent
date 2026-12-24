import { promisify } from "node:util";
import zlib from "node:zlib";
import type { FastifyInstance, FastifyRequest } from "fastify";

/* ── Pakowanie odpowiedzi API ────────────────────────────────────────────────
   Lista zwrotów i skrzynka to megabajty JSON-a, a panel pobiera je po każdej
   zmianie. Ten tekst pakuje się kilkunastokrotnie, a kolektory i laptopy
   dzielą jedno Wi-Fi hali. Przeglądarka i OkHttp proszą o gzip same
   i rozpakowują bez udziału kodu.

   Pakuje `zlib.gzip` w puli wątków, nie `gzipSync`: główny wątek ma w tym
   czasie obsługiwać skany. */

const gzip = promisify(zlib.gzip);

/** Poniżej tego progu odpowiedź i tak mieści się w kilku pakietach. */
const PROG_ZNAKOW = 4096;

/** Czy klient przyjmie gzip. `gzip;q=0` to jawna odmowa. */
export function przyjmujeGzip(req: FastifyRequest): boolean {
  const naglowek = String(req.headers["accept-encoding"] ?? "");
  return naglowek.split(",").some((czlon) => {
    const [nazwa, ...parametry] = czlon.trim().toLowerCase().split(/\s*;\s*/);
    return nazwa === "gzip" && !parametry.some((p) => /^q=0(\.0*)?$/.test(p));
  });
}

/**
 * Rusza tylko gotowy tekst z `/api/`, jak `withEtag`. Strumienie, zdjęcia
 * i zdarzenia SSE idą bez zmian. Stoi PO `withEtag`, bo skrót ma opisywać
 * treść, a nie jej opakowanie.
 */
export function withKompresja(app: FastifyInstance): void {
  app.addHook("onSend", async (req, reply, payload) => {
    if (typeof payload !== "string" || payload.length < PROG_ZNAKOW) return payload;
    if (!req.url.startsWith("/api/") || reply.getHeader("content-encoding")) return payload;
    reply.header("vary", "accept-encoding");
    if (!przyjmujeGzip(req)) return payload;
    const spakowane = await gzip(payload);
    reply.header("content-encoding", "gzip");
    reply.removeHeader("content-length");
    return spakowane;
  });
}
