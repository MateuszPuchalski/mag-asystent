import React from "react";
import type { Pomylka, PodsumowaniePomylek } from "../api/pomylki";
import { Karta, ile, miesiacSlownie, miesiacKrotko } from "../ui";

/* Kto ile razy był winny w miesiącu — pytanie, z którym właściciel otwierał
   arkusz na koniec miesiąca. Liczby zbierał i pakował stoją obok winy,
   bo bez nich „trzy razy winny" nie mówi, z ilu paczek.

   ZESTAWIENIE OSÓB WIDZI CAŁE BIURO, decyzją właściciela: kto zbierał
   i kto zawinił to wiedza do pracy, jak w arkuszu. Pusta
   lista znaczy, że nikogo jeszcze nie wpisano, i tabela wtedy nie staje. */
const ZRODLO: Record<Pomylka["zrodlo"], string> = {
  odmowa: "z odmowy wypłaty", dosylka: "z dosyłki", recznie: "zgłoszone ręcznie",
};

/* Statystyki miesiąca w czterech kolumnach: stany, pół roku wstecz, mylone
   towary i osoby. Wykres pół roku odpowiada na pytanie „lepiej
   czy gorzej", którego jedna liczba miesiąca nie rozstrzyga. Słupek to
   przycisk, bo następne pytanie brzmi zwykle „co było w tamtym miesiącu".

   KOLUMNY Z MIEJSCA, NIE Z OKNA. Karta stoi obok paska bocznego, więc
   szerokość okna nie mówi, ile ma miejsca. Progi okna ucinały czwartą
   kolumnę, a `auto-fit` łamie ją do następnego rzędu. */
export function Podsumowanie({ d, onMiesiac }: { d: PodsumowaniePomylek; onMiesiac: (m: string) => void }) {
  const najwiecej = Math.max(1, ...d.trend.map((t) => t.razem));
  const zrodla = (Object.keys(ZRODLO) as Array<Pomylka["zrodlo"]>).filter((z) => d.zrodla[z] > 0);
  return <Karta className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-x-6 gap-y-4 px-4 py-3 text-sm
    [&>*]:min-w-0" role="region"
    aria-label="Podsumowanie miesiąca">
    <div className="space-y-2">
      <p>W miesiącu: <b className="tabular-nums">{ile(d.razem, "pomyłka", "pomyłki", "pomyłek")}</b></p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-slate-700">
        <dt>do uzupełnienia</dt><dd className="text-right font-semibold tabular-nums">{d.stany.do_uzupelnienia}</dd>
        <dt>w toku</dt><dd className="text-right font-semibold tabular-nums">{d.stany.w_toku}</dd>
        <dt>zakończone</dt><dd className="text-right font-semibold tabular-nums">{d.stany.zakonczona}</dd>
      </dl>
      {zrodla.length > 0 && <p className="text-podpis text-slate-600">
        {zrodla.map((z) => `${d.zrodla[z]} ${ZRODLO[z]}`).join(" · ")}</p>}
      {/* Osoba bez winy nie trafia do rachunku osób, więc liczba stoi osobno. */}
      {d.bezWinnego > 0 && <p className="text-podpis text-slate-700">
        {ile(d.bezWinnego, "pomyłka", "pomyłki", "pomyłek")} bez wskazanego winnego</p>}
    </div>

    <div>
      <p className="mb-1 text-xs font-semibold text-slate-700">Ostatnie pół roku</p>
      <ol aria-label="Pomyłki w ostatnich miesiącach" className="flex items-end gap-1.5">
        {d.trend.map((t) => {
          const biezacy = t.miesiac === d.miesiac;
          return <li key={t.miesiac} className="flex-1">
            <button type="button" onClick={() => onMiesiac(t.miesiac)} aria-current={biezacy ? "true" : undefined}
              aria-label={`${miesiacSlownie(t.miesiac)}: ${ile(t.razem, "pomyłka", "pomyłki", "pomyłek")}`}
              className="flex w-full flex-col items-center gap-0.5 rounded hover:bg-slate-50">
              <span className={`text-podpis tabular-nums ${biezacy ? "font-semibold" : "text-slate-600"}`}>{t.razem}</span>
              <span className="flex h-12 w-full items-end" aria-hidden="true">
                <span className={`w-full rounded-t ${biezacy ? "bg-wertis-ink" : "bg-slate-300"}`}
                  style={{ height: `${Math.max(4, (t.razem / najwiecej) * 100)}%` }} />
              </span>
              <span className="text-podpis text-slate-600" aria-hidden="true">{miesiacKrotko(t.miesiac)}</span>
            </button>
          </li>;
        })}
      </ol>
    </div>

    <div>
      <p className="mb-1 text-xs font-semibold text-slate-700">Najczęściej mylone</p>
      {d.towary.length === 0
        ? <p className="text-slate-600">Żadna pomyłka nie ma jeszcze wpisanego towaru.</p>
        : <ol aria-label="Najczęściej mylone towary" className="space-y-0.5">
            {d.towary.map((t) => <li key={t.nazwa} className="flex gap-2">
              <span className="min-w-0 flex-1 truncate" title={t.nazwa}>{t.nazwa}</span>
              <span className="font-semibold tabular-nums">{t.ile}×</span>
            </li>)}
          </ol>}
    </div>

    {d.osoby.length > 0 && <div>
      <p className="mb-1 text-xs font-semibold text-slate-700">Osoby</p>
      <table className="w-full">
        <caption className="sr-only">Osoby w pomyłkach miesiąca</caption>
        <thead className="text-left text-podpis text-slate-600">
          <tr><th scope="col" className="font-semibold">Kto</th>
            <th scope="col" className="text-right font-semibold">zbierał</th>
            <th scope="col" className="text-right font-semibold">pakował</th>
            <th scope="col" className="text-right font-semibold">winny</th></tr>
        </thead>
        <tbody>
          {d.osoby.map((o) => <tr key={`${o.userId}-${o.nazwa}`}>
            <th scope="row" className="truncate text-left font-normal">{o.nazwa}</th>
            <td className="text-right tabular-nums">{o.zbieral}</td>
            <td className="text-right tabular-nums">{o.pakowal}</td>
            <td className={`text-right font-semibold tabular-nums ${o.winny > 0 ? "text-ranga-zle" : "text-slate-600"}`}>
              {o.winny}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </Karta>;
}
