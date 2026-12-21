# Serwer — zasady obszaru

Uzupełnia `CLAUDE.md` w korzeniu. Tam stoją zasady wspólne i bramki przed
wypchnięciem; tu to, co dotyczy wyłącznie `server/`.

## Trasy i serwisy

- **Trasa jest cienka, logika siedzi w serwisie z testem obok**
  (`*.test.ts`, `tsx --test`). Trasa sprawdza sesję i rolę, woła serwis
  i tłumaczy jego błąd na kod HTTP. *Strażnik: konwencja.*
- **Każda mutacja woła `logEvent`** (`services/events.ts`), zwykle w serwisie,
  nie w trasie. Dziennik biura to jedyny ślad, kto co zmienił.
  *Strażnik: konwencja.*
- **Role biura: `ROLE_BIUROWE` z `services/users.ts`.** Para
  `["biuro", "admin"]` wpisana z palca to miejsce, w którym nowa rola po
  cichu nie zadziała. *Strażnik: `src/routes/role-biura.test.ts`.*
- **`odmowa()` to wzorzec lokalny, nie wspólna funkcja.** Każdy plik tras
  ma własną, w jednym z dwóch kształtów: zwraca `{ kod, error }` albo sama
  wysyła 403. Kopiując, bierz kształt z pliku, w którym pracujesz.
- **`autoryzuj()` przy operacjach uprzywilejowanych** (`services/auth.ts`).
  Zapisuje wpis `privileged` z nazwą operacji, więc nie stawiaj go przy
  zwykłym zapisie. Inaczej zwykłe kliknięcie wygląda w dzienniku jak przelew.
- **Pusty JSON to brak ciała.** Parser w `buildApp()` przepuszcza pustą
  treść z `content-type: application/json` jako brak ciała, a resztę oddaje
  domyślnemu parserowi Fastify. Nie usuwaj go przy porządkach.
  *Strażnik: `src/routes/logo-dostawcy.test.ts`.*

## Praca w tle

- **Tickery wyłącznie w `main()`, nigdy w `buildApp()`.** Import `buildApp`
  w testach nie ma prawa uruchomić niczego w tle.
- **Wszystko, co odpytuje Allegro, idzie przez `uruchomTakt`**
  (`services/takt.ts`): rozrzut startu i respekt dla 429. Lista taktów stoi
  w `main()` w `index.ts`. Odświeżanie read-modelu Subiekta w tym samym
  `main()` chodzi zwykłym `setInterval` i tak ma zostać: to lokalny SQL,
  nie cudze API z limitem.

## Allegro

- **Kształt czytaj z `docs/allegro/swagger.yaml`, nie z pamięci** — zasada
  w korzeniu. Nowe pole mapujesz dopiero po znalezieniu go w SCHEMACIE,
  a wymagalność bierzesz z listy `required`.
- **Prywatność stoi w kształcie tabel.** Kolumna z członem `adres`,
  `telefon`, `mail`, `iban`, `pesel` i podobnymi zatrzyma
  `src/db/prywatnosc-schematu.test.ts`. Wyjątek dopisujesz tam z powodem
  i tylko razem z uzasadnieniem w `docs/obsluga-klienta.md`.

## Copilot (model językowy)

Model językowy woła się z `src/adapters/copilot.anthropic.ts`. Jedyny wyjątek
to rozpoznawanie wiadomości klientów, które robi Jev z
`src/adapters/copilot.jev.ts`, gdy stoi `TYPESAFE_API_KEY`. Rozpoznawanie
wchodzi przez `nadawcaKlasyfikacji` (`copilot.klasyfikator.ts`), a trasy
i takty wołają tylko to wejście, nigdy konkretnego dostawcę. Trzy drogi
rozpoznawania muszą iść do tego samego dostawcy, inaczej pomiar trafności
zmiesza dwa klasyfikatory.

Jev: model przypięty w kodzie (`MODEL_JEV`), nigdy alias `jev-latest`, bo
progi są dostrojone do wersji. Zmieniając pytania albo progi, podnieś
`PYTANIA_JEVA`. Granice kategorii stoją raz, w `OPISY_KATEGORII`, i czytają
je oba adaptery. Ich zmiana podnosi też `PROMPT_KLASYFIKACJI`. Jev ma
najlepszą trafność po angielsku, więc polską mierzy porównanie z Claude.

**Wersje instrukcji Claude.** `PROMPT_KLASYFIKACJI`, `PROMPT_SZKICU`
i `PROMPT_DOPYTANIA` idą do księgi przy każdym wywołaniu, a pomiar dzieli
wyniki po nich. Zmieniasz tekst instrukcji albo opis narzędzia w
`DEFINICJE`, podnosisz numer i dopisujesz nowy skrót. Instrukcja szkicu
wchodzi do dopytania, więc jej zmiana podnosi oba numery. Stare wpisy
zostają w tabeli. Schematu odpowiedzi (`zodOutputFormat`) strażnik nie
widzi, choć model go czyta. Zmiana pola schematu też podnosi numer.
*Strażnik: `src/adapters/wersje-instrukcji.test.ts`; schemat: konwencja.*

**Zmianę instrukcji szkicu albo modelu porównaj na zestawie testowym.**
`npm run copilot:zestaw` puszcza zapisane wejścia szkiców jeszcze raz
(`services/copilot-zestaw.ts`). Opcja `--instrukcja plik.txt` bierze tekst
kandydata bez wydania, więc porównanie stoi przed zmianą w kodzie. Powód:
wydanie trafia do magazynu samo, a testy z atrapą nie powiedzą, co model
napisze klientowi. Zestaw wymaga bazy z serwera magazynu, więc puszcza go
właściciel. *Strażnik: konwencja.*

**Jakość szkicu mierzy sędzia-model, ale dopiero po kalibracji.** Opcja
`--sedzia` ocenia nowe szkice rubryką ze znaczników biura (fakty, ton,
okazja), dzieli sprawy na naukę i sprawdzian i porównuje warianty
(`--wynik`, `--porownaj`). `--kalibracja` ocenia szkice, które biuro już
oceniło, i liczy zgodność. Najpierw kalibracja, bo sędzia niezgodny z biurem
mierzy własny gust. Czy lekcje biura pomagają, mówi para przebiegów
`--tylko-z-lekcjami` z `--bez-lekcji` i bez niego. Zmiana rubryki
(`INSTRUKCJA_OCENY`) albo jej enumów podnosi `PROMPT_OCENY`. *Strażnik: `copilot-sedzia.test.ts` pilnuje liczenia
i tego, że treść nie wychodzi, a `wersje-instrukcji.test.ts` tekstu rubryki.
Kolejność „najpierw kalibracja" i enumy rubryki: konwencja.*

**Zmianę instrukcji albo modelu klasyfikacji porównaj na zestawie klasyfikatora.**
`npm run copilot:klasyfikator` puszcza wiadomości z etykietą agenta, dzieli je
na naukę i sprawdzian i mierzy szum (`services/klasyfikator-zestaw.ts`).
Pętlę poprawek opisuje `docs/obsluga-klienta.md`. Porażki czytasz tylko
z nauki. *Strażnik: `klasyfikator-zestaw.test.ts` pilnuje, że sprawdzian nie
trafia do porażek. Reszta: konwencja.*

**Księgę pisze jeden pisarz**, `zapiszWKsiedze` z
`services/copilot-ksiega.ts`. Nowe zadanie modelu podaje w nim źródło,
wersję i kod błędu z `kodBledu`. Nowa liczba bez wartości to NULL, bo zero
udawałoby pomiar. *Strażnik: konwencja.*

Cztery reguły Claude z audytu promptów, każda po awarii albo o krok od niej:

- `output_config.effort` idzie tylko przez `wspieraWysilek`, bo Haiku 4.5
  i Sonnet 4.5 odrzucają go błędem 400.
- `max_tokens` liczy też myślenie, domyślnie włączone na claude-opus-5.
  Ucięty JSON to wywołanie zapłacone za nic, a sufit nie kosztuje nic.
- Kształt odpowiedzi wymusza `zodOutputFormat`. Instrukcja opisuje pola,
  nie każe „zwrócić JSON".
- Powód reguły i opis incydentu stoją w komentarzu obok instrukcji, nie
  w jej tekście. Model przejmuje przykłady i rejestr instrukcji, także
  myślniki.

Te reguły są przypięte do konkretnych modeli. Zmieniając model w
`COPILOT_MODEL`, sprawdź je od nowa z aktualną dokumentacją API, nie z pamięci.

## Testy

`npm test` zbiera wzorcem `"src/**/*.test.ts"` w cudzysłowie, więc Node
rozwija go rekurencyjnie. Bez cudzysłowu powłoka `sh` schodzi tylko jeden
katalog w głąb i test w `src/a/b/` nie uruchomiłby się nigdy, przy zielonym CI.
