import React, { useState } from "react";
import {
  useZlapanePomylki, type OsobaZlapanych, useOsobyPomylek, usePrzypiszPracownikaSellasist,
} from "../api/pomylki";
import { Blad, Karta, dzienMiesiac, ile, dataCyfrowa } from "../ui";
import { PackageCheck } from "lucide-react";
import { useJa } from "../api/rozmowy";

/* Pomyłki zbierania złapane przy pakowaniu, czyli DOBRA wiadomość: paczka nie
   wyszła z błędem, bo brak wyszedł przy pakowaniu. Stoją osobno od
   podsumowania, bo rejestr niżej liczy pomyłki, które doszły do klienta.
   Jedna liczba z obu mieszałaby złapane z przepuszczonymi. Obie stoją więc
   obok siebie w zdaniu, z tych samych dni: tak widać, czy kontrola działa.

   KTO ZBIERAŁ WIDZI CAŁE BIURO, decyzją właściciela, ta sama reguła co
   rachunek win rejestru. Serwer zna z dziennika
   Sellasist sam numer pracownika, bo API nie wystawia listy pracowników.
   Admin przypisuje numer osobie raz, a potem wszyscy widzą imię.

   BRAK DANYCH TO NIE ZERO. Pusta lista dni znaczy, że Sellasist nie oddał
   jeszcze żadnej pełnej doby. Padnięte zapytanie daje błąd zamiast bloku.
   Wyłączona integracja nie rysuje nic, bo zdanie o niej nie pomaga w żadnej
   pracy. */
export function ZlapanePrzyPakowaniu() {
  const z = useZlapanePomylki();
  if (z.error && !z.data) {
    return <Blad>Nie udało się wczytać pomyłek złapanych przy pakowaniu: {(z.error as Error).message}</Blad>;
  }
  if (!z.data?.wlaczone) return null;
  const { dni, razem, doKlienta } = z.data;
  const ikona = <PackageCheck size={16} className="shrink-0 text-ranga-ok" aria-hidden="true" />;
  if (dni.length === 0 || razem === null) {
    return <Karta className="flex items-center gap-2 px-4 py-2 text-sm" role="region" aria-label="Złapane przy pakowaniu">
      {ikona}
      <p className="text-slate-600">Pomyłki złapane przy pakowaniu: Sellasist nie podał jeszcze pełnego dnia.
        Liczba pojawi się po pierwszej pełnej dobie synchronizacji z ustawionym statusem.</p>
    </Karta>;
  }
  const wykrytych = razem + (doKlienta ?? 0);
  const od = dzienMiesiac(dni[0].data), doDnia = dzienMiesiac(dni[dni.length - 1].data);
  /* Okres stoi w zdaniu, bo doby nie idą za miesiącem wybranym nad rejestrem:
     czternaście dni wstecz bywa na przełomie dwóch miesięcy. */
  const okres = dni.length === 1 ? `Dnia ${od}` : `Od ${od} do ${doDnia}`;
  return <Karta className="space-y-1 px-4 py-2 text-sm" role="region" aria-label="Złapane przy pakowaniu">
    <p className="flex items-start gap-2">
      {ikona}
      {/* Biernik, bo liczba jest dopełnieniem „złapało": „1 pomyłkę", „2 pomyłki", „5 pomyłek". */}
      <span>{okres} pakowanie złapało{" "}
        <b className="tabular-nums">{ile(razem, "pomyłkę", "pomyłki", "pomyłek")} zbierania</b>, zanim paczka
        wyszła do klienta.</span>
    </p>
    {/* Imiesłów odmienia się z liczbą, bo zgadza się z rzeczownikiem: „1 pomyłkę
        przepuszczoną", „2 pomyłki przepuszczone", „5 pomyłek przepuszczonych".
        Proporcja dopiero przy czymś wykrytym, bo „0 z 0" nic nie mówi. */}
    {doKlienta !== null && <p className="pl-6">
      W tych dniach rejestr niżej zapisał{" "}
      <b className="tabular-nums">{ile(doKlienta, "pomyłkę przepuszczoną", "pomyłki przepuszczone",
        "pomyłek przepuszczonych")} do klienta</b>
      {wykrytych > 0 && <>, więc pakowanie zatrzymało{" "}
        <b className="tabular-nums">{razem} z {wykrytych}</b> wykrytych</>}.
    </p>}
    {/* Dzień nad liczbą, nie obok: czternaście dni mieści się w jednym rzędzie.
        Zero zostaje cyfrą, bo ta doba przyszła z Sellasist i naprawdę była
        czysta. Jaśniejsze, żeby oko szło do dni z pomyłkami. */}
    <ol aria-label="Złapane przy pakowaniu dzień po dniu" className="flex flex-wrap gap-x-3 gap-y-1 pl-6">
      {dni.map((d) => <li key={d.data} className="flex flex-col items-center leading-tight" title={dataCyfrowa(d.data)}>
        <span className="text-podpis text-slate-600">{dzienMiesiac(d.data)}</span>
        <span className="sr-only">: </span>
        <span className={`tabular-nums ${d.zlapanych > 0 ? "font-semibold" : "text-slate-600"}`}>{d.zlapanych}</span>
      </li>)}
    </ol>
    {z.data.osoby.length > 0 && <KtoZbieral osoby={z.data.osoby} bezOsoby={z.data.bezOsoby ?? 0} />}
  </Karta>;
}

/* Kto zbierał złapane, najczęstsi pierwsi. Najpierw imię z przypisania
   admina, potem login wyczytany z wpisów WMS Sellasist, na końcu sam numer.
   Numer bez przypisania ma u admina obok wybór osoby. Przypisanie zmienia
   imię w każdym wierszu, więc robi je jedna osoba. Wybór otwiera „zmień". */
function KtoZbieral({ osoby, bezOsoby }: { osoby: OsobaZlapanych[]; bezOsoby: number }) {
  const admin = useJa().data?.user.role === "admin";
  const lista = useOsobyPomylek();
  const przypisz = usePrzypiszPracownikaSellasist();
  const [zmieniany, setZmieniany] = useState<number | null>(null);
  return <div className="space-y-1 pl-6 pt-1" role="group" aria-label="Kto zbierał złapane">
    <p className="text-xs font-semibold text-slate-700">Kto zbierał</p>
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {osoby.map((o) => {
        const etykieta = `Pracownik Sellasist nr ${o.sellasistId}`;
        const bezImienia = o.login
          ? <b title={`${etykieta} — login z Sellasist`}>{o.login}</b>
          : <span className="text-slate-700" title="Imię przypisze admin">{etykieta}</span>;
        if (!admin) {
          return <li key={o.sellasistId} className="inline-flex items-center gap-2">
            {o.nazwa ? <b>{o.nazwa}</b> : bezImienia}
            <span className="font-semibold tabular-nums text-ranga-zle">{o.zlapanych}×</span>
          </li>;
        }
        const wybor = o.nazwa === null || zmieniany === o.sellasistId;
        return <li key={o.sellasistId} className="inline-flex items-center gap-2">
          {wybor
            ? <>
                {bezImienia}
                <select className="field w-44 text-sm" aria-label={`${etykieta} to`} value={o.userId ?? ""}
                  disabled={przypisz.isPending || !lista.data}
                  onChange={(e) => {
                    const userId = e.target.value ? Number(e.target.value) : null;
                    przypisz.mutate({ sellasistId: o.sellasistId, userId }, { onSuccess: () => setZmieniany(null) });
                  }}>
                  <option value="">— kto to? —</option>
                  {(lista.data ?? []).map((u) => <option key={u.userId} value={u.userId ?? ""}>{u.nazwa}</option>)}
                </select>
              </>
            : <>
                <b>{o.nazwa}</b>
                <button type="button" onClick={() => setZmieniany(o.sellasistId)} title={etykieta}
                  className="text-xs text-sky-700 underline underline-offset-2">zmień</button>
              </>}
          <span className="font-semibold tabular-nums text-ranga-zle">{o.zlapanych}×</span>
        </li>;
      })}
    </ul>
    {/* Bez ustalonej osoby: dziennik jeszcze nie pytany albo bez zebrania,
        np. status przestawił system. Liczba osobno, żeby suma się zgadzała. */}
    {bezOsoby > 0 && <p className="text-podpis text-slate-600">
      {ile(bezOsoby, "pomyłka", "pomyłki", "pomyłek")} bez ustalonej osoby</p>}
    <Blad>{(przypisz.error as Error | null)?.message}</Blad>
  </div>;
}
