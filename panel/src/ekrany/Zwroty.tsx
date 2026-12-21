import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Undo2 } from "lucide-react";
import type { Kubelek, Zwrot } from "../api/typy";
import {
  useCofnijKorekte, useCofnijKwote, useCofnijNotatkeZwrotu, useCofnijWerdykt,
  useDopiszPozycje, useFaktura, useIloscZwrocona, useKorekta, useKwota,
  useNotatkaZwrotu, useOcena, useOtworzPonownie, usePomylonyTowar, usePotracenie,
  useRozjazdyZwrotow, useSprawdzWszystkiePlatnosci, useWerdykt, useZamknijRecznie,
  useZdejmijPozycje, useZglosRabat, useZwrot, useZwroty,
} from "../api/zwroty";
import { useKursorListy } from "../nawigacja/kursor";
import { ZlaPaczka } from "../pomylki/ZlaPaczka";
import { useSkaner } from "../skaner";
import { DrogaKlienta } from "../sprawy/DrogaKlienta";
import { PasekPorzadku, posortuj, usePorzadek } from "../sprawy/Porzadek";
import { SkrotyKlawiszy } from "../sprawy/Skroty";
import { pasujeDoFrazy, rozbij } from "../sprawy/szukanie";
import { Blad, Karta, Pusto, SIATKA_TRZECH_KOLUMN, SrodekIDowody, KARTA_PRACY, KARTA_DOWODOW } from "../ui";
import { FiltrZWiecej } from "../ui/FiltrZWiecej";
import { KolumnaKolejki } from "../ui/KolumnaKolejki";
import { useCiagiZwrotu } from "../zwroty/ciagi";
import { Decyzje } from "../zwroty/Decyzje";
import { polecanyKandydat } from "../zwroty/Dokument";
import { DolozTowar } from "../zwroty/DolozTowar";
import { Dowody } from "../zwroty/Dowody";
import { Etapy } from "../zwroty/Etapy";
import type { AkcjeKlawiszy } from "../zwroty/klawisze";
import { klawiszeNaPasku, klawiszKubelka } from "../zwroty/klawiszeKubelka";
import { identyfikatory, kody } from "../zwroty/kodyZwrotu";
import { KUBELKI, Kolejka } from "../zwroty/Kolejka";
import { Koszyk, NowyKoszyk } from "../zwroty/Koszyk";
import { Naglowek } from "../zwroty/Naglowek";
import { NaOutlet } from "../zwroty/NaOutlet";
import { NieOdeslany } from "../zwroty/NieOdeslany";
import { NAZWA_ROZJAZDU, PasekOgona, PasekUwag } from "../zwroty/PasekUwag";
import { Pieniadze } from "../zwroty/Pieniadze";
import { Pozycje } from "../zwroty/Pozycje";
import { PrzelacznikZwrotow } from "../zwroty/Przelacznik";
import { SITA_DECYZJI, sitoDecyzji, type SitoDecyzji } from "../zwroty/sita";
import { PrzyciskSprawdzenia, WynikSprawdzenia } from "../zwroty/SprawdzWszystkie";
import { Szukanie } from "../zwroty/Szukanie";
import { SzybkiZwrot } from "../zwroty/SzybkiZwrot";
import { usePieniadzeZwrotu } from "../zwroty/usePieniadzeZwrotu";
import { useSzukanieZwrotow } from "../zwroty/useSzukanieZwrotow";
import { Wiadomosc } from "../zwroty/Wiadomosc";
import { ZamkniecieReczne } from "../zwroty/ZamkniecieReczne";

/* ── Ekran zwrotów ───────────────────────────────────────────────────────────
   Trzy kolumny, jak skrzynka — dwa ekrany obsługi mają mieć jeden nawyk,
   nie dwa.

   Ekran nie wystawia korekty — robi to człowiek w Subiekcie — więc mówi to
   wprost przy polu numeru. Pieniądze oddaje przycisk ODDAJ PIENIĄDZE.

   Klawiatura działa także w części, która niczego nie zapisuje: strzałki
   chodzą po kolejce, cyfry przełączają kubełek.                            */

/* Kubełki przeglądania, nie pracy: stoją pod „Więcej”. Na wierzchu zostaje to,
   co czeka na biuro — decyzja, ocena, zwrot pieniędzy i korekta. */
const POD_WIECEJ: ReadonlyArray<Kubelek | null> = ["odrzucony", "zamkniety", null];

export function Zwroty() {
  const { id } = useParams();
  const nawiguj = useNavigate();
  const [kubelek, setKubelek] = useState<Kubelek | null>("decyzja");
  /* Sito DO DECYZJI; `null` = cały kubełek. Powód w `zwroty/sita.ts`. */
  const [sito, setSito] = useState<SitoDecyzji | null>(null);
  const werdykt = useWerdykt();
  const ocena2 = useOcena();
  const kwota = useKwota();
  const korekta = useKorekta();
  const cofnijKorekte = useCofnijKorekte();
  const cofnijKwote = useCofnijKwote();
  const cofnijWerdykt = useCofnijWerdykt();
  const ilosc = useIloscZwrocona();
  const rabat = useZglosRabat();
  const pieniadze = usePieniadzeZwrotu();
  const potracenie = usePotracenie();
  const faktura = useFaktura();
  const dopisz = useDopiszPozycje();
  const zdejmij = useZdejmijPozycje();
  const [bladDopisania, setBladDopisania] = useState("");
  const [bladRabatu, setBladRabatu] = useState("");
  const [bladFaktury, setBladFaktury] = useState("");
  const pomylony = usePomylonyTowar();
  const trwa = werdykt.isPending || ocena2.isPending || kwota.isPending
    || korekta.isPending || cofnijKorekte.isPending || cofnijKwote.isPending
    || cofnijWerdykt.isPending || ilosc.isPending || pomylony.isPending
    || potracenie.isPending;
  /* Konflikt wersji ma brzmieć jak zdanie, nie jak kod. Serwer przysyła je
     gotowe przy 409 — panel go nie układa od nowa. */
  const bledy = [werdykt.error, ocena2.error, kwota.error, korekta.error, cofnijKorekte.error,
    cofnijKwote.error, cofnijWerdykt.error, ilosc.error, pomylony.error,
    potracenie.error];
  const bladDecyzji = bledy.find(Boolean) instanceof Error
    ? String((bledy.find(Boolean) as Error).message) : "";
  const { data, isLoading, error } = useZwroty();

  /* WSZYSTKIE to siódma zakładka, nie siódmy kubełek. Kubełki dalej
     są silnikiem pracy — każdy niesie jedno pytanie — a ta zakładka jest do
     SZUKANIA: „gdzie stoi ten zwrot", nie „co mam zrobić".

     Ekran nie czyta tożsamości: zwroty prowadzi całe biuro, więc sita
     Moje/Niczyje tu nie ma. `zMoje={false}` w pasku klawiszy mówi to
     wprost: klawisze `m` i `n` nie istnieją. Filtry przewoźnika i dat
     wchłonęło szukanie, bo fraza zna przewoźnika i nazwy z naklejki. */
  const wKubelku = useMemo(() => kubelek === null
    ? (data?.zwroty ?? [])
    : (data?.zwroty ?? []).filter((z) => z.kubelek === kubelek
      && (kubelek !== "decyzja" || sito === null || sitoDecyzji(z) === sito)),
  [data, kubelek, sito]);
  /* Liczniki sit z CAŁEGO kubełka, nie z listy po sicie — inaczej wybór
     jednego sita zerowałby liczby pozostałych. */
  const ileWSicie = useMemo(() => {
    const ile: Record<SitoDecyzji, number> = { doreczone: 0, w_drodze: 0, bez_skanu: 0, nie_odeslal: 0 };
    for (const z of data?.zwroty ?? []) if (z.kubelek === "decyzja") ile[sitoDecyzji(z)]++;
    return ile;
  }, [data]);

  /* Wynik hurtowego sprawdzenia żyje TU, nie w pasku szukania: przełączenie
     kubełka nie może go zgasić, bo agent czyta go, przeglądając kolejkę. */
  /* Wynik i błąd czyta się wprost z mutacji: żyje w ekranie, więc przeżywa
     zmianę kubełka, a ponowny klik sam czyści poprzedni wynik. */
  const sprawdzWszystkie = useSprawdzWszystkiePlatnosci();
  const zamknijRecznie = useZamknijRecznie();
  const otworzPonownie = useOtworzPonownie();
  /* Błąd zamknięcia niesie numer zwrotu z tego samego powodu co w `usePieniadzeZwrotu`:
     odpowiedź bywa spóźniona, a operator stoi już przy następnym zwrocie. */
  const [bladZamkniecia, setBladZamkniecia] = useState<{ zwrotId: number; tekst: string } | null>(null);
  const notatka = useNotatkaZwrotu();
  const cofnijNotatke = useCofnijNotatkeZwrotu();
  const [bladNotatki, setBladNotatki] = useState("");
  const rozjazdy = useRozjazdyZwrotow();
  const otworz = (zwrotId: number) => nawiguj(`/obsluga/zwroty/${zwrotId}`);
  const szukanie = useSzukanieZwrotow(otworz);
  const { fraza } = szukanie;
  /* Grupa z paska „Do sprawdzenia", po której zawężona jest lista. */
  const [filtrRozjazdu, setFiltrRozjazdu] = useState<string | null>(null);

  /* Filtr liczy się TUTAJ, w pamięci ekranu — tą samą drogą co filtr kubełka
     i z tego samego powodu: lista przyjeżdża w całości, bo zwrotów w pracy są
     dziesiątki, nie tysiące. Szukanie po fragmencie na serwerze musiałoby albo
     rozluźnić `znajdzZwrotPoKodzie` (a ono ma być DOKŁADNE, bo samo otwiera
     zwrot), albo dołożyć trasę z dziennikiem — czyli zapisać, czego ktoś
     szukał. Enter zostaje, bo `POST /skan` zna też numery paczek, których
     w modelu pracy nie ma.

     Fraza dzieli się po spacjach (`pasujeDoFrazy`): człowiek
     z kartonem w ręku ma kilka drobnych uchwytów naraz, a żaden sam nie
     zawęża. */
  const { porzadek, ustaw: ustawPorzadek } = usePorzadek(
    "wertis.zwroty.porzadek", ["termin", "otwarto", "kwota"], "termin");

  const pasujace = useMemo(() => {
    /* Grupa rozjazdów zawęża jak szukanie — przez wszystkie kubełki, bo
       „rozliczony bez korekty" stoi w ZAMKNIĘTYCH, a „po terminie" w kilku
       naraz. Klucz rozjazdu to numer zwrotu albo jego identyfikator. */
    if (filtrRozjazdu) {
      const klucze = new Set((rozjazdy.data?.rozjazdy ?? [])
        .filter((r) => r.rodzaj === filtrRozjazdu).map((r) => r.klucz));
      return (data?.zwroty ?? []).filter((z) => klucze.has(z.numer ?? z.externalId));
    }
    if (!rozbij(fraza).length) return null;
    return (data?.zwroty ?? []).filter((z) => pasujeDoFrazy(kody(z), fraza));
  }, [data, fraza, filtrRozjazdu, rozjazdy.data]);

  /* Szukanie PRZEBIJA kubełek. Bez tego operator wpisuje numer, widzi „ten
     kubełek jest pusty" i nie ma jak się dowiedzieć, że zwrot stoi w
     ZAMKNIĘTYCH. Kod jest mocniejszy niż zakładka, na którą ktoś przed chwilą
     kliknął — tak samo jak adres w pasku przeglądarki. */
  /* ── PORZĄDEK: DOMYŚLNIE TERMIN ──────────────────────────────────────────
     Pracę prowadzi pytanie „co się najbardziej pali", więc domyślny jest
     termin. Inny porządek wybiera agent sam.

     TRZY OSIE, nie cztery: zwrot nie ma „ostatniego ruchu" — nie prowadzi
     rozmowy, więc nie ma czego pytać. Kwotą jest suma pozycji, bo ona stoi
     przy KAŻDYM zwrocie; `kwotaGrosze` bywa pusta do czasu decyzji, a dwie
     różne kwoty pod jedną etykietą wprowadzałyby w błąd. */
  /* ── PACZKA W DRODZE NA KOŃCU ───────────────────────────────────────────
     DO DECYZJI nie miesza zwrotów, przy których
     jest co zrobić, z paczkami, które jeszcze nie przyszły. Porządek po
     terminie spycha je w dół sam, ale porządek po dacie albo kwocie wplatałby
     je między pracę. Podział stoi PO sortowaniu i go nie łamie: w obu
     częściach zostaje kolejność, którą wybrał człowiek. */
  const widoczne = useMemo(() => {
    const posortowane = posortuj(pasujace ?? wKubelku, porzadek, {
      otwarto: (z) => z.utworzono,
      termin: (z) => z.terminAt,
      kwota: (z) => z.sumaPozycjiGrosze,
    });
    const wDrodze = (z: Zwrot) => z.dniDoTerminu === null
      && z.kubelek !== "zamkniety" && z.kubelek !== "odrzucony";
    return [...posortowane.filter((z) => !wDrodze(z)), ...posortowane.filter(wDrodze)];
  }, [pasujace, wKubelku, porzadek]);

  const wybrany = id ? Number(id) : null;
  const zwrot = data?.zwroty.find((z) => z.id === wybrany) ?? null;
  /* Kandydatów na dokument sprzedaży niesie DOPIERO szczegół zwrotu, nie
     kolejka: liczą się z okna sześćdziesięciu dni sprzedaży, a kolejka ma
     dziesiątki wierszy. Jeden otwarty zwrot to jedno takie liczenie. */
  const szczegol = useZwrot(wybrany);
  /* Dokument sprzedaży, który Enter w DO KOREKTY przyjmuje.
     Automat ZW bez dokumentu nie ruszy (`wiazania.ts`), więc w tym kubełku
     brak dokumentu jest PIERWSZĄ rzeczą do zrobienia — pierwszy Enter
     przyjmuje podsuniętego kandydata, następny stawia kursor w numerze
     korekty. Szczegół musi być TEGO zwrotu: przy przełączaniu kandydaci
     poprzedniego stoją w pamięci podręcznej jeszcze chwilę. */
  const polecany = zwrot?.kubelek === "korekta" && zwrot.faktura.dokId === null
    && szczegol.data?.zwrot?.id === zwrot.id
    ? polecanyKandydat(szczegol.data.kandydaciFaktury ?? []) : null;

  /* Wejście z paska adresu na zwrot z innego kubełka ma pokazać ten zwrot,
     a nie pustą listę. Adres jest tu źródłem prawdy, kubełek za nim idzie. */
  useEffect(() => {
    if (zwrot && kubelek !== null && zwrot.kubelek !== kubelek) setKubelek(zwrot.kubelek);
    /* Ta sama zasada dla sita: zwrot z adresu ma stać na liście, którą widać. */
    if (zwrot?.kubelek === "decyzja" && sito !== null && sitoDecyzji(zwrot) !== sito) setSito(null);
  }, [zwrot?.id]);

  /**
   * CAŁY kod otwiera zwrot, fragment tylko zawęża listę.
   *
   * Ekran sam otwiera przy jednym wyniku, więc dopasowanie przybliżone
   * prowadziłoby do CUDZEJ sprawy — a przy zwrocie znaczy to cudzego klienta
   * i cudze pieniądze. Ta sama zasada stoi przy skanie.
   *
   * Otwarcie w pół pisania nie jest wpadką: otwarty zwrot niczego nie mutuje
   * (zero zapisu przy patrzeniu), pole zostaje z tekstem, a dopisanie znaku
   * przenosi ekran dalej. Dwa zwroty o tym samym kodzie — na przykład dwa
   * zwroty z jednego zamówienia — nie otwierają żadnego; wybiera człowiek.
   */
  useEffect(() => {
    const czlony = rozbij(fraza);
    /* JEDEN CZŁON I DOKŁADNIE. Fraza wieloczłonowa zawęża listę,
       ale nigdy nie otwiera sama: dopasowanie po fragmentach jest z natury
       przybliżone, a to jest ekran, z którego wychodzi się z czyimś zwrotem
       i czyimiś pieniędzmi. Ta sama zasada trzyma `znajdzZwrotPoKodzie`. */
    if (czlony.length !== 1) return;
    const f = czlony[0];
    const trafienia = (data?.zwroty ?? []).filter((z) => identyfikatory(z).includes(f));
    if (trafienia.length === 1 && trafienia[0].id !== wybrany) {
      nawiguj(`/obsluga/zwroty/${trafienia[0].id}`);
    }
  }, [fraza, data]);

  /**
   * Przełączenie kubełka PRZESTAWIA TEŻ KURSOR.
   *
   * Bez tego jeden klawisz zmieniał listę, a zaznaczenie zostawało na zwrocie
   * z poprzedniego kubełka — środkowa kolumna pokazywała wtedy pytanie nowego
   * kubełka nad klawiszami starego. Operator musiał dokliknąć wiersz, czyli
   * dokładnie to jedno kliknięcie, którego ten ekran miał nie mieć.
   */
  const przelacz = (k: Kubelek | null) => {
    setKubelek(k);
    /* Kubełek zaczyna się bez sita — sito wybrane tydzień temu chowałoby
       część kubełka bez widocznego powodu. */
    setSito(null);
    /* Kliknięcie w kubełek jest prośbą o TEN kubełek, więc zdejmuje filtr.
       Inaczej przełącznik wyglądałby na zepsuty: lista zostawałaby ta sama. */
    szukanie.wyczysc();
    const pierwszy = (data?.zwroty ?? []).find((z) => k === null || z.kubelek === k);
    nawiguj(pierwszy ? `/obsluga/zwroty/${pierwszy.id}` : "/obsluga/zwroty");
  };

  /* Po `P` przyjęty zwrot schodzi z kubełka, a `j` ma otworzyć ten, który
     stanął na jego miejscu. Powód przy `nawigacja/kursor.ts`. */
  const idz = useKursorListy(widoczne, wybrany, (z) => nawiguj(`/obsluga/zwroty/${z.id}`));

  /* Rejestr akcji dla klawiszy, które sięgają do stanu kolumny środkowej
     (powód odmowy, zaznaczenie pozycji) — powód w `zwroty/klawisze.ts`. */
  const akcje = useRef<AkcjeKlawiszy>({});

  const ciagi = useCiagiZwrotu(zwrot,
    { werdykt, ocena: ocena2, kwota, odmowaPlatnosci: pieniadze.odmowaPlatnosci });

  const przyjmijDokument = (dokId: number | null) => {
    if (!zwrot) return;
    setBladFaktury("");
    faktura.mutate({ id: zwrot.id, dokId },
      { onError: (e) => setBladFaktury((e as Error).message) });
  };

  /* Skróty idą TĄ SAMĄ drogą co czytnik. Dwa niezależne nasłuchy
     nie umiałyby się dogadać, który klawisz jest czyj — a numer listu
     `600000367616070023174201` zawiera wszystkie cyfry kubełków. */
  /* `wPolach`: skan działa także przy kursorze w notatce, kwocie
     czy loginie. Seria czytnika nie zostaje w polu — zakładka słucha
     etykiety CAŁY CZAS. */
  useSkaner(
    (kod) => { void szukanie.naSkan(kod); },
    (e) => {
      if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); idz(1); }
      else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); idz(-1); }
      else if (/^[1-6]$/.test(e.key)) przelacz(KUBELKI[Number(e.key) - 1].id);
      else if (e.key === "7") przelacz(null);
      /* Bez klawiszy `m` i `n`, bo sita tu nie ma. Martwy klawisz
         w nasłuchu jest gorszy niż jego brak: milczy i uczy, że nie działa. */
      else klawiszKubelka(e, {
        zwrot, trwa, akcje, ciagi,
        onPrzyjmij: () => { if (zwrot) werdykt.mutate(
          { id: zwrot.id, decyzja: "przyjety", powod: null, wersja: zwrot.wersja }); },
        onOcena: (pozycjaId, ocena, koszId) => { if (zwrot) ocena2.mutate(
          { pozycjaId, ocena, wersja: zwrot.wersja, koszId }); },
        onDokument: polecany ? () => przyjmijDokument(polecany.dokId) : null,
        onCofnijKorekte: () => { if (zwrot) cofnijKorekte.mutate(
          { id: zwrot.id, wersja: zwrot.wersja }); },
      });
    },
    { wPolach: true },
  );

  /* Zapytanie padło i nie ma danych: błąd zamiast listy, a kubełki bez liczb.
     Pusta lista albo „0” przy awarii czytałyby się jako „nic nie czeka”.
     Nieudane odświeżenie przy danych w pamięci nie zdejmuje ekranu, bo
     serwer znika przy każdej aktualizacji, a operator jest w środku zwrotu. */
  const bezDanych = Boolean(error && !data);

  const opis = KUBELKI.find((k) => k.id === kubelek);

  /* Czy przy tym zwrocie zostało coś do zrobienia z pieniędzmi.
     Czytane z RENDERU, nie z `onSuccess`: korekta nie rusza żadnej z tych
     dwóch bramek (`zwrot-pieniedzy.ts`), więc wartość sprzed zapisu jest ta
     sama co po nim — a nie ściga się z odświeżeniem zapytania. */
  const stanPieniedzy = szczegol.data?.pieniadze;
  const pieniadzeCzekaja =
    Boolean(stanPieniedzy?.moznaZwrocic || stanPieniedzy?.moznaZapisacPrzelew);

  /* Ekran trzyma się okna, a przewijają się KOLUMNY. Pion strony byłby
     drogą do zgubienia kolejki: żeby dojść do dołu dowodów, operator
     zjeżdżałby z oczu liście, po której chodzi klawiszami.

     Pasek kartotek stoi POZA gridem, w zewnętrznej kolumnie. Jako warunkowy
     wiersz `auto` byłby pułapką: bez paska pierwsza karta wpadałaby w ten
     wiersz i cała blokada znikała. Kolumna flexa nie ma tego problemu — nie
     ma dziecka, nie ma wiersza, nie ma odstępu.

     `lg:grid-rows-[minmax(0,1fr)]` nie jest ozdobą: pojedynczy wiersz `auto`
     mierzy się do `max-content`, więc przy treści wyższej niż okno grid
     wylewałby się poza kontener zamiast przyciąć ścieżkę. */
  return <div className="flex flex-col gap-4 lg:h-full lg:min-h-0">
    {/* ── JEDEN RZĄD NAGŁÓWKA ───────────────────────────────────────────
        Przełącznik, pasek kartotek i przycisk nowego koszyka stoją w jednym
        rzędzie, żeby oszczędzić wysokość. Pasek kartotek bierze resztę
        szerokości, a na wąskim ekranie rząd się zawija.
        Zwroty i kosze pod jedną zakładką — powód w `Przelacznik.tsx`. */}
    <div className="flex shrink-0 flex-wrap items-start gap-2">
      <PrzelacznikZwrotow teraz="zwroty" />
      <NowyKoszyk />
      <div className="min-w-0 flex-1">
        <PasekUwag bilans={data?.kartoteki} stan={data?.stan} rozjazdy={rozjazdy.data?.rozjazdy ?? []}
          filtr={filtrRozjazdu}
          /* Grupa zdejmuje frazę: dwa filtry naraz dawałyby pustą listę
             bez widocznego powodu. */
          onFiltr={(r) => { setFiltrRozjazdu(r); if (r) szukanie.zdejmijFraze(); }} />
      </div>
    </div>
    {data?.stan && <PasekOgona stan={data.stan} />}
    <Koszyk />
    {/* Obok koszyka, bo to ta sama praca: co wyjęte z pudła, gdzie idzie.
        Outlet nie ma pudła ani dokumentu — ma listę i czyjeś ręce. */}
    <NaOutlet />
    <div className={SIATKA_TRZECH_KOLUMN}>
    {/* ── KOLUMNA LISTY Z JEDNEJ FORMY ────────────────────────────────────
        Układ pasm stoi w `ui/KolumnaKolejki.tsx`, tak samo jak w skrzynce,
        koszach, reklamacjach i dostawach. Zwroty oddają liście wysokość, którą zajmowało
        siedem kafli: na wierzchu stoją cztery kubełki pracy biura, a odrzucone,
        zamknięte i wszystkie — pod „Więcej”. Klawisze 1–7 zostają bez zmian.

        KOLEJNOŚĆ, POMOC I HURTOWE SPRAWDZENIE W RZĘDZIE TYTUŁU. Szukanie
        zwrotów to skaner z własnym rzędem (`zwroty/Szukanie.tsx`), więc
        dokładanie mu sąsiadów zrobiłoby z niego to, czym nie jest. */}
    <KolumnaKolejki tytul="Zwroty" etykieta="Kolejka zwrotów"
      akcje={<>
        <PasekPorzadku porzadek={porzadek} dozwolone={["termin", "otwarto", "kwota"]}
          onZmien={ustawPorzadek} />
        <PrzyciskSprawdzenia trwa={sprawdzWszystkie.isPending} onSprawdz={() => sprawdzWszystkie.mutate()} />
      {/* `sita={false}`: sita „Niczyje" tu nie ma, więc pomoc nie obiecuje
          klawisza `n`. */}
      <SkrotyKlawiszy zMoje={false} sita={false} kubelkow={KUBELKI.length}
          dodatkowe={klawiszeNaPasku({ zwrot, kubelek, jestDokument: Boolean(polecany),
            moznaZwrocic: Boolean(stanPieniedzy?.moznaZwrocic), szybka: ciagi.szybka.stan })} />
      </>}
      /* „Wszystkie" wchodzi do tej samej tablicy co kubełki, zamiast wisieć
         osobnym przyciskiem: to ten sam wybór, tylko bez zawężenia. Numer
         klawisza liczy się z długości listy, więc dopisanie kubełka nie
         zostawia w podpowiedzi nieaktualnej cyfry. */
      kubelki={<FiltrZWiecej<Kubelek | null> wybrany={kubelek} onWybierz={przelacz}
        wiecej={POD_WIECEJ}
        pozycje={[
          ...KUBELKI.map((k, i) => ({ klucz: k.id, etykieta: k.etykieta,
            ile: data ? data.liczniki?.[k.id] ?? 0 : undefined,
            podpowiedz: `${k.pytanie} (klawisz ${i + 1})` })),
          { klucz: null, etykieta: "Wszystkie", ile: data?.zwroty.length,
            podpowiedz: `Wszystkie zwroty (klawisz ${KUBELKI.length + 1})` },
        ]} />}
      szukaj={<Szukanie {...szukanie.pola} ile={pasujace?.length ?? null}
        onFraza={(v) => { szukanie.zmienFraze(v); if (v) setFiltrRozjazdu(null); }}
        pod={<WynikSprawdzenia wynik={sprawdzWszystkie.data ?? null}
          blad={sprawdzWszystkie.error ? (sprawdzWszystkie.error as Error).message : ""}
          onZamknij={sprawdzWszystkie.reset} />} />}

      /* PYTANIE KUBEŁKA W JEDNYM RZĘDZIE. Pasmo niesie jedno zdanie i milczy
         przy szukaniu oraz w zakładce WSZYSTKIE, gdzie pytania nie ma.

         SITA W PAŚMIE PYTANIA, nie w rzędzie kubełków: dzielą jeden kubełek,
         więc stoją tam, gdzie widać, który. Cztery pigułki z liczbami nie
         mieszczą się obok pytania w jednym rzędzie, więc sito jest listą.
         Wybór przestawia kursor na pierwszy zwrot sita — powód przy `przelacz`.

         AKTYWNA GRUPA ROZJAZDÓW stoi w miejscu pytania: lista mówi, dlaczego
         jest krótsza, i ma wyjście jednym kliknięciem. */
      drugi={filtrRozjazdu
        ? <>
          <span className="text-xs font-semibold text-amber-900">
            Tylko: {NAZWA_ROZJAZDU[filtrRozjazdu] ?? filtrRozjazdu} ({pasujace?.length ?? 0})</span>
          <button type="button" onClick={() => setFiltrRozjazdu(null)}
            className="ml-auto text-xs text-amber-900 underline">wyczyść</button>
        </>
        : !pasujace && kubelek !== null
          ? <>
            <span className="shrink-0 text-xs font-semibold text-slate-600">{opis?.pytanie}</span>
            {kubelek === "decyzja" &&
              <select aria-label="Sito do decyzji" value={sito ?? ""}
                onChange={(e) => {
                  const s = (e.target.value || null) as SitoDecyzji | null;
                  setSito(s);
                  const pierwszy = (data?.zwroty ?? []).find((z) => z.kubelek === "decyzja"
                    && (s === null || sitoDecyzji(z) === s));
                  nawiguj(pierwszy ? `/obsluga/zwroty/${pierwszy.id}` : "/obsluga/zwroty");
                }}
                title={sito ? SITA_DECYZJI.find((x) => x.id === sito)?.podpowiedz : "Wszystkie zwroty do decyzji"}
                className={`field ml-auto w-auto min-w-0 flex-1 py-0.5 text-xs font-semibold ${
                  sito ? "border-wertis-ink" : ""}`}>
                {/* Suma sit, nie licznik serwera: cztery liczby obok mają się
                    do niej dodawać co do sztuki. */}
                <option value="">wszystkie · {Object.values(ileWSicie).reduce((a, b) => a + b, 0)}</option>
                {SITA_DECYZJI.map((x) => <option key={x.id} value={x.id} title={x.podpowiedz}>
                  {x.etykieta} · {ileWSicie[x.id]}</option>)}
              </select>}
          </>
          : undefined}>
      {/* Klawisze NA EKRANIE, wzorem reklamacji. Dekalog p. 2:
          rozpoznanie jest tańsze od pamiętania. Pasek pokazuje klawisze
          OGLĄDANEGO kubełka, bo tylko one coś tam robią.
          Sit „moje"/„niczyje" tu nie ma: zwrot nie nosi prowadzącego. */}
      {bezDanych
        ? <div className="p-3"><Blad>{(error as Error).message}</Blad></div>
        : isLoading
        ? <Pusto waga="lista">Wczytuję kolejkę…</Pusto>
        : <Kolejka zwroty={widoczne} wybrany={wybrany}
            zKubelkiem={Boolean(pasujace) || kubelek === null}
            onWybierz={(z) => nawiguj(`/obsluga/zwroty/${z}`)} />}
    </KolumnaKolejki>

    {/* Praca i dowody w jednym pojemniku poniżej `xl` — powód przy `SrodekIDowody`. */}
    <SrodekIDowody>
    <Karta className={KARTA_PRACY}>
      {/* Bez kolejki nie ma czego wybrać, więc środek milczy. */}
      {!zwrot
        ? bezDanych ? null : <Pusto ikona={Undo2}>
            Wybierz zwrot z kolejki — strzałkami albo kliknięciem.</Pusto>
        : <>
            <Naglowek zwrot={zwrot} />
            {/* Droga klienta pod nagłówkiem: gdzie ten zakup jest i jakie inne
                sprawy już miał. Ten zwrot stoi na niej jako „tu jesteś”, nie
                jako łącze do siebie. Poza `Naglowek`, bo jego testy nie mają
                klienta zapytań, a pasek pyta serwer.
                „Zła paczka" stoi przy drodze, bo dotyczy tego samego zakupu:
                zły towar w zwrocie zakłada pomyłkę z tym zamówieniem. */}
            <div className="flex shrink-0 items-start gap-3 border-b border-slate-200 bg-wertis-paper px-4 py-3 empty:hidden">
              <DrogaKlienta plaska orderId={zwrot.orderId} biezaca={{ rodzaj: "zwrot", id: zwrot.id }} />
              <ZlaPaczka className="ml-auto shrink-0" login={zwrot.kupujacyLogin} zamowienie={zwrot.orderId}
                konto={zwrot.konto} />
            </div>
            {/* Oś etapów: gdzie jest sprawa i co jeszcze przed nią —
                zamiast zdań rozsianych po sekcjach. */}
            <Etapy kubelek={zwrot.kubelek} poKorekcie={Boolean(zwrot.korektaNumer)} />
            {/* Pasek stoi NAD produktami i nie przewija się razem z nimi:
                decyzja o całym zwrocie ma być pod ręką także wtedy, gdy
                operator zjechał na dziewiątą pozycję. */}
            <SzybkiZwrot zwrot={zwrot} stan={ciagi.szybka.stan} trwa={ciagi.szybka.trwa || trwa}
              blad={ciagi.szybka.blad} onStart={ciagi.szybka.pusc} />
            <NieOdeslany zwrot={zwrot} trwa={ciagi.nieOdeslany.trwa || trwa}
              blad={ciagi.nieOdeslany.blad} onOdmow={ciagi.nieOdeslany.odmow} />
            <Decyzje zwrot={zwrot} trwa={trwa} blad={bladDecyzji} akcje={akcje}
              /* KURSOR SCHODZI PO TYCH DWÓCH DECYZJACH, i tylko po nich
                 (§25a.2). Odmowa i zapisany numer korekty WYPROWADZAJĄ zwrot
                 z drabiny — nie ma przy nim następnego pytania, więc trzymanie
                 go na ekranie kazałoby odklikać się z gotowej sprawy. Werdykt
                 „przyjmij" i ocena zostawiają zwrot w pracy: kolumna środkowa
                 pokazuje wtedy pytanie następnego kubełka i to jest cała
                 droga, której operator ma nie szukać. */
              onWerdykt={(decyzja, powod) =>
                werdykt.mutate({ id: zwrot.id, decyzja, powod, wersja: zwrot.wersja },
                  { onSuccess: () => { if (decyzja === "odrzucony") idz(1); } })}
              /* KOREKTA PRZESUWA KURSOR TYLKO WTEDY, GDY PIENIĄDZE SĄ
                 ZAŁATWIONE. Biuro wystawia korektę zwykle PRZED wypłatą, więc
                 przejście na następny zwrot uciekałoby dokładnie przed
                 pieniędzmi. Dwie drogi do wypłaty, dwie bramki: przez Allegro
                 (`moznaZwrocic`) i przelewem poza nim (`moznaZapisacPrzelew`,
                 przy pobraniu jedyna). Obie zamknięte znaczą, że przy tym
                 zwrocie nie ma już czego kliknąć — dopiero wtedy wolno zabrać
                 go z oczu. */
              onKorekta={(numer) =>
                korekta.mutate({ id: zwrot.id, numer, wersja: zwrot.wersja },
                  { onSuccess: () => { if (!pieniadzeCzekaja) idz(1); } })}
              onCofnijKorekte={() =>
                cofnijKorekte.mutate({ id: zwrot.id, wersja: zwrot.wersja })}
              onCofnijKwote={() =>
                cofnijKwote.mutate({ id: zwrot.id, wersja: zwrot.wersja })}
              onCofnijWerdykt={() =>
                cofnijWerdykt.mutate({ id: zwrot.id, wersja: zwrot.wersja })} />
            {/* `key` na zwrocie: otwarte okno i wpisany powód nie przechodzą
                na następny zwrot. */}
            <ZamkniecieReczne key={`zamkniecie-${zwrot.id}`} zwrot={zwrot}
              pieniadzeCzekaja={pieniadzeCzekaja}
              trwa={zamknijRecznie.isPending || otworzPonownie.isPending}
              blad={bladZamkniecia?.zwrotId === zwrot.id ? bladZamkniecia.tekst : ""}
              onZamknij={(powod, poSukcesie) => {
                setBladZamkniecia(null);
                const zwrotId = zwrot.id;
                zamknijRecznie.mutate({ id: zwrotId, wersja: zwrot.wersja, powod }, {
                  /* Jak po korekcie: zamknięty zwrot schodzi z kubełka, więc
                     kursor idzie na następny, a nie zostaje na pustym miejscu. */
                  onSuccess: () => { poSukcesie(); idz(1); },
                  onError: (e) => setBladZamkniecia({ zwrotId, tekst: (e as Error).message }),
                });
              }}
              onOtworz={() => {
                setBladZamkniecia(null);
                const zwrotId = zwrot.id;
                otworzPonownie.mutate({ id: zwrotId, wersja: zwrot.wersja },
                  { onError: (e) => setBladZamkniecia({ zwrotId, tekst: (e as Error).message }) });
              }} />
            {/* Pieniądze STOJĄ POD DECYZJAMI, nie w kolumnie dowodów: to jest
                ostatni krok tej pracy i ma być tam, gdzie operator właśnie
                patrzy, a nie o kolumnę dalej. */}
            {/* `key` na ZWROCIE, jak przy `Pozycje` niżej. Bez niego
                sekcja zostałaby zamontowana przy przejściu na zwrot z pamięci
                podręcznej, a z nią otwarty formularz odmowy z kodem i powodem
                poprzedniego zwrotu — gotowy do wysłania pod cudzym numerem. */}
            {szczegol.data?.pieniadze && <Pieniadze key={`pieniadze-${zwrot.id}`}
              stan={szczegol.data.pieniadze}
              przedWerdyktem={zwrot.kubelek === "decyzja"}
              kodAllegro={zwrot.rejectionCode}
              nazwyPozycji={Object.fromEntries(zwrot.pozycje.flatMap((p) =>
                p.rabat.lineItemId ? [[p.rabat.lineItemId, p.nazwa]] : []))}
              akcje={akcje}
              {...pieniadze.dlaSekcji(zwrot)} />}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {/* `key` na ZWROCIE: przełączenie zwrotu w kolejce ma montować
                  listę od nowa. Bez tego zostawał w niej stan poprzedniego —
                  zaznaczenie pozycji i haczyk przy koszcie dostawy — a zapis
                  kwoty szedł z cudzymi identyfikatorami. */}
              {/* KLUCZ Z PRZEDROSTKIEM. `Wiadomosc` niżej też kluczy
                  się zwrotem, a dwa rodzeństwa z jednym kluczem React myli:
                  po skanie kolejnego zwrotu zostawałaby lista poprzedniego. */}
              <Pozycje key={`pozycje-${zwrot.id}`} zwrot={zwrot} trwa={trwa} blad={bladDecyzji}
                akcje={akcje} onWszystkieNaStan={() => void ciagi.wszystkieNaStan().catch(() => {})}
                trwaRabat={rabat.isPending} bladRabatu={bladRabatu}
                onOcena={(pozycjaId, ocena, koszId) =>
                  ocena2.mutate({ pozycjaId, ocena, wersja: zwrot.wersja, koszId })}
                onKwota={(pozycjeIds, dostawa) =>
                  kwota.mutate({ id: zwrot.id, pozycjeIds, dostawa, wersja: zwrot.wersja })}
                onPotracenie={(pozycjaId, grosze, powod) =>
                  potracenie.mutate({ pozycjaId, grosze, powod, wersja: zwrot.wersja })}
                onIlosc={(pozycjaId, ile) =>
                  ilosc.mutate({ pozycjaId, ilosc: ile, wersja: zwrot.wersja })}
                onPomylony={(pozycjaId, tak, opis) =>
                  pomylony.mutate({ pozycjaId, pomylony: tak, opis, wersja: zwrot.wersja })}
                onZglosRabat={(pozycjaId) => {
                  setBladRabatu("");
                  rabat.mutate({ pozycjaId },
                    { onError: (e) => setBladRabatu((e as Error).message) });
                }}
                doDopisania={szczegol.data?.doDopisania ?? []}
                sklady={szczegol.data?.sklady ?? {}}
                wierszeDokumentu={szczegol.data?.wierszeDokumentu ?? []}
                bladDopisania={bladDopisania}
                onDopisz={(zamPozycjaId) => {
                  setBladDopisania("");
                  dopisz.mutate({ id: zwrot.id, zamPozycjaId, wersja: zwrot.wersja },
                    { onError: (e) => setBladDopisania((e as Error).message) });
                }}
                onZdejmij={(pozycjaId) => {
                  setBladDopisania("");
                  zdejmij.mutate({ id: zwrot.id, pozycjaId, wersja: zwrot.wersja },
                    { onError: (e) => setBladDopisania((e as Error).message) });
                }} />
              {/* DOŁOŻENIE TOWARU DO KOSZYKA stoi POD pozycjami,
                  bo to ostatnia rzecz przy otwartym kartonie: najpierw oceniam
                  to, co klient zgłosił, potem dokładam to, czego w zgłoszeniu
                  nie ma. Pasek koszyka pokazuje się dopiero z zawartością, więc
                  pierwszej sztuki nie dałoby się tam zeskanować.

                  TYLKO PRZY ZWROCIE, KTÓRY JESZCZE ŻYJE. Skaner przy sprawie,
                  której nie ma jak zmienić, obiecuje ruch, po którym serwer
                  odmówi. */}
              {zwrot.kubelek !== "zamkniety" && zwrot.kubelek !== "odrzucony" &&
                <DolozTowar />}
              {/* Gotowa wiadomość do klienta — `key`, bo edytowana
                  treść jednego zwrotu nie ma prawa przejść na następny. */}
              <Wiadomosc key={`wiadomosc-${zwrot.id}`} zwrot={zwrot} />
            </div>
          </>}
    </Karta>

    {/* Cała ta kolumna jest do czytania, więc cała jedzie do scrollera —
        `Dowody` nie muszą o tym wiedzieć. */}
    <Karta className={KARTA_DOWODOW}>
      <div className="min-h-0 flex-1 overflow-y-auto">
      {zwrot
        ? <Dowody zwrot={zwrot} os={szczegol.data?.os ?? []}
            kosze={szczegol.data?.kosze ?? []}
            trwaNotatka={notatka.isPending || cofnijNotatke.isPending}
            bladNotatki={bladNotatki}
            onNotatka={(tekst) => {
              setBladNotatki("");
              notatka.mutate({ id: zwrot.id, notatka: tekst.trim() || null, wersja: zwrot.wersja },
                { onError: (e) => setBladNotatki((e as Error).message) });
            }}
            onCofnijNotatke={() => {
              setBladNotatki("");
              cofnijNotatke.mutate({ id: zwrot.id, wersja: zwrot.wersja },
                { onError: (e) => setBladNotatki((e as Error).message) });
            }}
            kandydaciFaktury={szczegol.data?.kandydaciFaktury ?? []}
            fakturaTrwa={faktura.isPending} fakturaBlad={bladFaktury}
            onFaktura={przyjmijDokument} />
        : <Pusto waga="lista">
            Dowody pokażą się po wybraniu zwrotu.</Pusto>}
      </div>
    </Karta>
    </SrodekIDowody>
    </div>
  </div>;
}
