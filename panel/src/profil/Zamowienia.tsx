import React, { useState, useId } from "react";
import {
  type ProfilKlienta as Profil, useSellasistZamowienia, useNotatkaSellasist,
} from "../api/spoiwo";
import { Karta, dzien, czas, Blad, Skopiuj, Przycisk } from "../ui";
import {
  ChevronDown, ChevronRight, ShoppingBag, ExternalLink, Warehouse, AlertTriangle,
} from "lucide-react";
import { zlote } from "../api/zwroty";
import { ZlaPaczka } from "../pomylki/ZlaPaczka";

/* Zamówienie rozwija się do pozycji i paczki. Zwinięte domyślnie: przy stałym
   kliencie lista ma kilkanaście zakupów, a pytanie dotyczy zwykle jednego. */
export function Zamowienia({ d }: { d: Profil }) {
  const [otwarte, setOtwarte] = useState<string | null>(null);
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Zamówienia">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Zamówienia</b>
      <span className="ml-2 text-sm text-slate-600">{d.zamowienia.length}</span></div>
    {d.zamowienia.length === 0
      ? <p className="px-4 py-2 text-sm text-slate-500">Nie kupował u nas.</p>
      : <ul>{d.zamowienia.map((z) => {
          const rozwiniete = otwarte === z.id;
          const anulowane = z.status === "CANCELLED";
          return <li key={z.id} className="border-t first:border-t-0">
            <button type="button" aria-expanded={rozwiniete}
              onClick={() => setOtwarte(rozwiniete ? null : z.id)}
              className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-slate-50 ${
                anulowane ? "text-slate-500" : ""}`}>
              {rozwiniete ? <ChevronDown size={15} className="shrink-0" /> : <ChevronRight size={15} className="shrink-0" />}
              <ShoppingBag size={15} className="shrink-0 text-slate-500" />
              <span className="w-32 shrink-0 whitespace-nowrap tabular-nums">{z.kupionoAt ? dzien(z.kupionoAt) : "—"}</span>
              <span className="min-w-0 flex-1 truncate">
                {z.pozycje.map((p) => p.nazwa).join(", ") || "Zamówienie bez pozycji"}</span>
              <span className="shrink-0 text-xs text-slate-600">
                {anulowane ? "anulowane" : z.przesylka ?? ""}</span>
              <span className="w-24 shrink-0 text-right font-semibold tabular-nums">
                {zlote(z.sumaGrosze, z.waluta ?? "PLN")}</span>
            </button>
            {rozwiniete && <div className="border-t border-slate-100 bg-slate-50 px-12 py-2 text-sm">
              <ul className="space-y-0.5">
                {z.pozycje.map((p, i) => <li key={i} className="flex gap-3">
                  <span className="w-10 shrink-0 tabular-nums text-slate-600">{p.ilosc}×</span>
                  <span className="min-w-0 flex-1">{p.nazwa}</span>
                  <span className="shrink-0 tabular-nums">{zlote(p.cenaGrosze, z.waluta ?? "PLN")}</span>
                </li>)}
              </ul>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {z.link && <a href={z.link} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-slate-600 underline hover:text-slate-900">
                  zamówienie {z.id} w Allegro<ExternalLink size={11} /></a>}
                {/* Przy rozwiniętym zakupie, bo pomyłka dotyczy jednej paczki,
                    a numer zamówienia agent ma tu pod ręką. */}
                <ZlaPaczka login={d.login} zamowienie={z.id} konto={z.konto} />
              </div>
              <SellasistZamowienia zamowienie={z.id} rozwiniete={rozwiniete} />
            </div>}
          </li>;
        })}</ul>}
  </Karta>;
}

/* ── ZAMÓWIENIE W SELLASIST ─────────────────────────────────────────────────
   Agent odpowiada klientowi tutaj, a paczkę pakuje magazyn w Sellasist.
   Pytanie „czemu paczka jeszcze nie wyszła” miało odpowiedź tylko tam,
   a prośba do pakującego szła telefonem. Sekcja przynosi jedno i drugie.

   ODCZYT DOPIERO PO ROZWINIĘCIU. Notatki serwer czyta z Sellasist na żywo,
   a stały klient ma kilkanaście zakupów, z których pytanie dotyczy jednego.
   Bez integracji nie ma nic: pusta sekcja przy każdym zamówieniu uczyłaby
   ją pomijać, zanim integracja ruszy.

   BRAKI NA GÓRZE, bo to one zatrzymują wysyłkę (dekalog p. 2). Daty
   zebrania i pakowania stoją jednym zdaniem: po spakowaniu zebranie
   niczego już nie rozstrzyga.

   Podpis autora notatki dokłada serwer. Panel go nie dopisuje, bo dwa
   podpisy w jednej notatce pakujący czytałby jak dwie osoby. */

/** Lustro `LIMIT_NOTATKI` z `services/sellasist-notatki.ts` — dłuższą serwer odrzuca. */
const LIMIT_NOTATKI_SELLASIST = 1000;

/** Termin bywa samym dniem; dzień czytany w południe nie przeskoczy przez strefę. */
const terminSellasist = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? dzien(`${v}T12:00:00`) : czas(v);

function SellasistZamowienia({ zamowienie, rozwiniete }: { zamowienie: string; rozwiniete: boolean }) {
  const w = useSellasistZamowienia(zamowienie, rozwiniete);
  const dodaj = useNotatkaSellasist(zamowienie);
  const [tekst, setTekst] = useState("");
  const idPola = useId();
  if (w.isLoading) return <p className="mt-2 text-xs text-slate-600">Sprawdzam zamówienie w Sellasist…</p>;
  if (w.error) return <div className="mt-2"><Blad>{(w.error as Error).message}</Blad></div>;
  const d = w.data;
  if (!d?.wlaczony) return null;
  const z = d.zamowienie;
  const tresc = tekst.trim();
  const blad = dodaj.error as Error | null;
  const wyslij = () => {
    if (!tresc || dodaj.isPending) return;
    dodaj.mutate(tresc, { onSuccess: () => setTekst("") });
  };

  return <section aria-label="Sellasist" className="mt-2 space-y-2 border-t border-slate-200 pt-2">
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <Warehouse size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
      <b>Sellasist</b>
      {z && <>
        <span className="text-xs text-slate-600">zamówienie {z.id}</span>
        {/* Zamówienie spoza lustra ma stan NIEZNANY. „Jeszcze nie zebrano” przy
            paczce dawno doręczonej byłoby nieprawdą, a nie brakiem danych. */}
        {z.wLustrze
          ? <span className="font-semibold">{z.status ?? "bez statusu"}</span>
          : <span className="text-slate-600">stan zamówienia jeszcze nie dotarł z Sellasist.</span>}
        {z.wLustrze && z.statusAt && <span className="text-xs text-slate-600">od {czas(z.statusAt)}</span>}
      </>}
      {/* Przy błędzie odczytu nie wiemy, czy zna — mówi o tym zdanie błędu niżej. */}
      {!z && !d.notatkiBlad && <span className="text-slate-600">nie zna tego zamówienia.</span>}
    </p>
    <Blad>{d.notatkiBlad}</Blad>
    {z && <>
      {z.wLustrze && z.braki.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
        <p className="flex items-center gap-1.5 font-semibold">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />Brakuje do spakowania — paczka nie wyjdzie</p>
        <ul className="mt-1 space-y-0.5" aria-label="Braki do spakowania">
          {z.braki.map((b, i) => <li key={i} className="flex gap-3">
            <span className="min-w-0 flex-1">{b.nazwa}</span>
            <span className="shrink-0 tabular-nums">jest {b.jest} z {b.potrzeba}</span>
          </li>)}
        </ul>
      </div>}
      {z.wLustrze && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        <dt className="text-slate-600">Magazyn</dt>
        <dd>{z.spakowanoAt ? `spakowano ${czas(z.spakowanoAt)}`
          : z.zebranoAt ? `zebrano ${czas(z.zebranoAt)}, jeszcze bez etykiety` : "jeszcze nie zebrano"}</dd>
        {z.termin && <><dt className="text-slate-600">Termin wysyłki</dt><dd>{terminSellasist(z.termin)}</dd></>}
        {z.przesylki.length > 0 && <><dt className="text-slate-600">Etykiety</dt>
          <dd><ul className="space-y-0.5">{z.przesylki.map((p) => <li key={p.waybill}
            className="flex flex-wrap items-center gap-x-2">
            <span className="inline-flex items-center gap-0.5 font-mono text-xs text-slate-700">
              {p.waybill}<Skopiuj tekst={p.waybill} tytul="Kopiuj numer etykiety" /></span>
            {p.usluga && <span className="text-xs text-slate-600">{p.usluga}</span>}
            {p.utworzonoAt && <span className="text-xs text-slate-600">{czas(p.utworzonoAt)}</span>}
          </li>)}</ul></dd></>}
        {z.kopie.length > 0 && <><dt className="text-slate-600">Kopie</dt>
          <dd>{z.kopie.length} (nr {z.kopie.join(", ")}) — zwykle dosyłki</dd></>}
      </dl>}
      <div>
        <p className="text-xs font-semibold text-slate-700">Notatki w Sellasist</p>
        {d.notatki.length > 0
          ? <ul className="mt-1 space-y-1" aria-label="Notatki w Sellasist">
              {d.notatki.map((n, i) => <li key={i}>
                {n.data && <span className="mr-2 text-xs text-slate-600">{czas(n.data)}</span>}
                <span className="whitespace-pre-line">{n.tekst}</span>
              </li>)}
            </ul>
          /* Przy błędzie odczytu „brak notatek” byłby nieprawdą — zdanie błędu stoi wyżej. */
          : !d.notatkiBlad && <p className="text-xs text-slate-600">Brak notatek.</p>}
      </div>
      <form aria-label="Notatka do Sellasist" onSubmit={(e) => { e.preventDefault(); wyslij(); }}>
        <label htmlFor={idPola} className="text-xs font-semibold text-slate-700">Notatka dla magazynu</label>
        <textarea id={idPola} rows={2} value={tekst} maxLength={LIMIT_NOTATKI_SELLASIST}
          onChange={(e) => { setTekst(e.target.value); if (dodaj.isError) dodaj.reset(); }}
          placeholder="Widzi ją pakujący w Sellasist, np. dołożyć pasek do tej paczki"
          className="field mt-1 w-full resize-y text-sm" />
        <Blad>{blad?.message}</Blad>
        <Przycisk type="submit" wariant="glowny" className="mt-2" disabled={!tresc || dodaj.isPending}>
          {dodaj.isPending ? "Wysyłam…" : "Dodaj notatkę do Sellasist"}</Przycisk>
      </form>
    </>}
  </section>;
}
