/* ── CSV dla Excela PL, składany w przeglądarce ─────────────────────────
   Średnik, bo przecinek jest w polskim Excelu separatorem dziesiętnym.
   BOM na początku, bo bez niego Excel PL rozjeżdża polskie znaki.
   Liczby z przecinkiem, żeby arkusz liczył je jak liczby, a nie tekst. */

export const poleCsv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export const liczbaCsv = (n: number) => String(n).replace(".", ",");

/** Data i godzina lokalnie, bez strefy: tak ją wpisuje człowiek w arkuszu. */
export function czasCsv(v: string | null | undefined): string {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const dwa = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${dwa(d.getMonth() + 1)}-${dwa(d.getDate())} ${dwa(d.getHours())}:${dwa(d.getMinutes())}`;
}

/** Wiersze już sformatowane w pola; nagłówek idzie bez cudzysłowów. */
export function zbudujCsv(naglowek: string[], wiersze: string[][]): string {
  return "﻿" + [naglowek.join(";"), ...wiersze.map((w) => w.join(";"))].join("\r\n") + "\r\n";
}

export function pobierzCsv(tresc: string, nazwa: string) {
  const url = URL.createObjectURL(new Blob([tresc], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nazwa;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
