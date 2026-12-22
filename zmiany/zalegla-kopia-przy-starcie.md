---
rodzaj: patch
tytul: zaległa kopia bazy powstaje przy starcie serwera
---

Serwer robił dobową kopię bazy tylko między 1:00 a 5:00. Komputer wyłączany na
noc nie trafiał w to okno, więc kopii nie było od tygodni. Teraz serwer
nadrabia ją przy pierwszym starcie danego dnia, zanim zacznie przyjmować
połączenia. Start trwa wtedy o kilka sekund dłużej. Kolejny restart tego
samego dnia drugiej kopii nie robi.

Komputer uśpiony, a nie wyłączony, budzi się bez startu serwera. Wtedy zaległa
kopia czeka na najbliższy restart, a stan systemu przypomina o niej po dwóch
dobach.
