---
rodzaj: patch
tytul: szybsze listy w panelu i mniej danych przez sieć
---

**Zwroty, skrzynka, raport sygnatur i postęp liczenia otwierają się szybciej.**
Serwer obsługuje jedno żądanie naraz, więc krótsza lista w biurze to też krótsze
czekanie skanera w hali.

- Lista zwrotów czyta tylko zamówienia, do których jest zwrot, a stan rabatów
  bierze jednym odczytem. Wcześniej pytała bazę osobno o każdą pozycję.
- Raport sygnatur i lista rozmów liczą ostatnie zdarzenie złączeniem, a nie
  osobnym odczytem na wiersz.
- Uzgodnienie liczy listę zwrotów raz, a nie osobno na każde sprawdzenie.
- Odpowiedzi serwera i pliki panelu idą przez sieć skompresowane.
- Znika trasa wymuszonego przekazania rozmowy. Panel jej nie woła, odkąd nie ma
  w nim przejęć. Wpisy w dzienniku zostają czytelne.
