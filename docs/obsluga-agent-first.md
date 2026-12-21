# Obsługa klienta: agent pierwszy, człowiek do wyjątków

Decyzja właściciela z 21 grudnia 2026. Agent prowadzi skrzynkę i reklamacje
od pierwszej wiadomości do zamknięcia. Człowiek rozstrzyga wyjątki,
przegląda próbkę wysłanych odpowiedzi i trzyma wyłącznik. Zakres to obsługa
klienta. Magazyn i zapis do Subiekta zostają bez zmian.

Ten plik mówi, dokąd zmierzamy i w jakiej kolejności. Jak działa przepływ
kategorii, mówi `docs/panel-obslugi-klienta.md` §14.6e i §14.6f.

## Punkt startu

Rozpoznanie, szkic i przepływ kategorii już stoją. Na żywo mogą działać
kategorie z `NA_ZYWO_MOZLIWE` w `server/src/services/przeplyw-kategorii.ts`.
Każdą włącza właściciel w `PRZEPLYW_NA_ZYWO`. Reklamacje nie mają dziś
agenta (§25b.8a).

## Kiedy sprawa idzie do człowieka

1. Niska pewność rozpoznania albo szkic z twierdzeniem bez źródła.
2. Kategoria, której przepływ nie ma prawa działać sam.
3. Sprzeczne dane: zamówienie, stan i słowa klienta mówią co innego.
4. Klient prosi o człowieka albo grozi sądem, UOKiK lub opinią.
5. Trzecia wiadomość klienta w sprawie, której agent nie zamknął.

## Etapy

| etap | co zmienia | stan |
|---|---|---|
| E1 | stan zamówienia, pytanie o towar, dostępność i zwrot mogą iść na żywo | 0.649.0 |
| E2 | agent sam dopytuje o zdjęcie, model i numer, sam zleca weryfikację hali | plan |
| E3 | skrzynka jako lista wyjątków, bezpiecznik zdejmujący kategorię do cienia | plan |
| E4a | automat proponuje uznanie reklamacji w cieniu, pomiar zgodności w Analizie | 0.650.0 |
| E4b | reklamacja śledzi paczkę, którą klient odsyła do nas, do serwisu albo do producenta | 0.651.0 |
| E4c | automat podpowiada w cieniu przypomnienia o dowodach i nadaniu, terminie i serwisie | 0.652.0 |
| E4d | przypomnienia do klienta wychodzą same, po liczbach z cienia | plan |
| E5 | agent kończy sprawę klienta, gdy reguła z tabeli S6 jest spełniona | plan |
| E6a | automat w cieniu mówi następny krok sprawy klienta z wszystkich kolejek | 0.653.0 |
| E6b | automat w cieniu proponuje zamówienie rozmowy, gdy wybór jest jednoznaczny | @wydanie |
| E6 | agent prowadzi sprawę klienta przez wszystkie kolejki i sam stawia następny krok | plan |

## Bezpieczniki

Wyłącznik każdej kategorii i sufit wysyłek na godzinę liczony z bazy zostają.
Przegląd po fakcie zostaje. Zapis do Subiekta dalej czeka na zgodę
właściciela, bo agent go nie dotyka.

## Rozstrzygnięte

Werdykt reklamacji przygotowuje agent, a wysyła człowiek jednym kliknięciem
(21 grudnia 2026). Powód: uznanie i odmowa to pieniądze i ślad w Allegro,
których nie da się cofnąć. Jasne uznania automat ma kiedyś wysyłać sam, ale
najpierw liczy je w cieniu (E4a). Odmowa zostaje przy człowieku.

## Otwarte decyzje właściciela

Czy agent sam kończy sprawę klienta. Czy
„pilne" od agenta przestawia kolejkę. Przy jakim progu złych ocen kategoria
wraca do cienia.
