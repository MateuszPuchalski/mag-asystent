---
rodzaj: patch
tytul: zaległe porównanie z Subiektem nadrabia się w dzień
---

Serwer porównywał zapisy z Subiektem tylko między 1:00 a 5:00. Na komputerze
wyłączanym na noc porównanie nie chodziło więc od tygodni. Teraz zaległe
nadrabia pierwszy udany import z Subiekta po 5:00, raz na dobę. Porównanie
tylko czyta: niczego nie poprawia w Subiekcie ani w stanach.

Adres zapisany w trakcie importu nie liczy się tego dnia jako rozjazd, bo
kopia danych z Subiekta jeszcze go nie zna.
