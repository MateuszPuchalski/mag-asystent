---
rodzaj: minor
tytul: szkice odpowiedzi czytają bazę PIM
---

**Szkic odpowiedzi wie, do jakich maszyn część pasuje.** Przy pytaniu o ofertę
albo zamówienie szkic dostaje z bazy PIM parametry części, numery OEM i werdykt
dla maszyny, o której pisze klient. „Pasuje" pada tylko tam, gdzie PIM pozwala
to pokazać. Gdy PIM nie zna maszyny, szkic nie zgaduje.

**Copilot znajduje nasze części do maszyny klienta.** Klient podaje model,
a szkic proponuje części, które według PIM do niego pasują.

Połączenie tylko czyta `/api/v1` PIM-a. Gdy PIM nie odpowiada, szkic powstaje
bez niego, a `/api/health` o tym mówi. Instrukcja szkicu ma w księdze wersję
`s4`, bo doszły dwa narzędzia.

**[wymaga działania]** Załóż konto w PIM-ie poleceniem
`konto_ai.py --nazwa "Mag Asystent"` i wpisz `PIM_URL`, `PIM_USER_ID` oraz
`PIM_PIN` w Ustawieniach, w grupie „Baza PIM". Kroki: DEPLOY.md, „Baza PIM".
Bez tego serwer działa jak dotąd, bez PIM-a.
