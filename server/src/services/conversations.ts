import { czyAutoresponder } from "./autoresponder.js";
import type { DatabaseSync } from "node:sqlite";
import { db, transaction } from "../db/db.js";
import { publishConversationEvent } from "./conversation-realtime.js";
import { ConversationConflict, imieAutora } from "./rozmowa-wspolne.js";
import { logEvent } from "./events.js";
import { statusZapisany, zapiszZmianeStatusu } from "./rozmowa-status.js";

/* ── Rozmowa: zapisy ─────────────────────────────────────────────────────────
   Wiadomość, prowadzący, szkic, komentarz i priorytet. Stan rozmowy liczy
   `rozmowa-status.ts`, a wskazania oferty stoją w `rozmowa-wskazania.ts`.     */

export interface NowaWiadomosc {
  conversationId: number;
  channelAccountId: number;
  externalMessageId: string;
  direction: "incoming" | "outgoing";
  body: string;
  sentAt: string;
}

/**
 * AUTOODPOWIEDŹ ROZPOZNAJEMY RAZ, PRZY ZAPISIE.
 *
 * Reguła zna jedno miejsce, a kolumna niesie wynik dalej — do kolejki i do
 * wyliczenia stanu. Liczenie tego przy odczycie kazałoby powtórzyć regułę
 * w SQL-u, a dwie kopie rozjechałyby się przy pierwszej poprawce.
 *
 * Kierunek jest CZĘŚCIĄ reguły, nie warunkiem przed nią: tylko WYCHODZĄCE,
 * bo klient cytujący nasze potwierdzenie niesie ten sam podpis, a jego list
 * jest pytaniem, nie odbiciem. Kierunek jest ZAWĘŻONY do dwóch wartości, bo
 * goły `string` przepuściłby literówkę, a ta dałaby ciche zero.
 *
 * Wołających jest dwóch: `zapiszWiadomosc` i synchronizator skrzynki. Pominięta
 * flaga liczyłaby naszą autoodpowiedź jako ruch biura, a pytanie klienta
 * znikałoby z listy czekających na odpowiedź.
 */
export function flagaAutoodpowiedzi(
  direction: NowaWiadomosc["direction"], tresc: string,
): 0 | 1 {
  return direction === "outgoing" && czyAutoresponder(tresc) ? 1 : 0;
}

/** Zapis z synchronizacji. Unikalny klucz robi z ponownego przebiegu no-op. */
export function zapiszWiadomosc(dane: NowaWiadomosc, database: DatabaseSync = db()): number | null {
  const auto = flagaAutoodpowiedzi(dane.direction, dane.body);
  const wynik = database.prepare(`
    INSERT INTO message(
      conversation_id, channel_account_id, external_message_id, direction, body, sent_at,
      auto_odpowiedz
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_account_id, external_message_id) DO NOTHING
  `).run(
    dane.conversationId,
    dane.channelAccountId,
    dane.externalMessageId,
    dane.direction,
    dane.body,
    dane.sentAt,
    auto,
  );
  const id = wynik.changes === 0 ? null : Number(wynik.lastInsertRowid);
  /* ── ZDARZENIE NIESIE KIERUNEK ────────────────────────────────────────────
     Panel zapalał pasek „Klient dopisał nową wiadomość" na KAŻDE
     `message.created` — także na naszą własną odpowiedź, która wraca
     z synchronizacji, i na autoodpowiedź. Agent odpisywał i po chwili dostawał
     od panelu wiadomość, że odpisał mu klient.

     Kierunek i znacznik odbicia jadą więc w zdarzeniu: bez nich odbiorca nie
     ma z czego odróżnić pytania od echa własnej pracy, a dociąganie rozmowy
     tylko po to, żeby to sprawdzić, robiłoby zapytanie na każdą wiadomość. */
  if (id !== null) {
    publishConversationEvent("message.created", dane.conversationId, {
      messageId: id, odKlienta: dane.direction === "incoming", automatyczna: auto === 1,
    });
  }
  return id;
}

/**
 * Atomowe przejęcie: tylko jedna instrukcja UPDATE może zmienić wolny wiersz.
 *
 * Całość idzie transakcją, bo przejęcie zapisuje TRZY rzeczy naraz:
 * właściciela na rozmowie, wiersz historii przypisań i zdarzenie audytu.
 * Rozjazd między nimi znaczyłby rozmowę z właścicielem, którego nikt nie
 * przydzielił.
 */
export function przejmijRozmowe(conversationId: number, userId: number, expectedVersion: number,
  database: DatabaseSync = db()) {
  const wynik = transaction(database, () => {
    const result = database.prepare(`UPDATE conversation
      SET assigned_user_id=?, version=version+1, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id=? AND assigned_user_id IS NULL AND version=?`).run(userId, conversationId, expectedVersion);
    if (result.changes === 0) {
      /* Czas przejęcia bierze się z HISTORII przypisań, nie z `updated_at`
         rozmowy: ten drugi rusza się przy każdym zapisie szkicu i pokazywałby
         nie moment przejęcia, tylko ostatnią dowolną zmianę. */
      const winner = database.prepare(`SELECT c.version, u.user_id, u.name,
        (SELECT a.assigned_at FROM conversation_assignment a
          WHERE a.conversation_id=c.id AND a.unassigned_at IS NULL
          ORDER BY a.id DESC LIMIT 1) AS assigned_at
        FROM conversation c LEFT JOIN app_user u ON u.user_id=c.assigned_user_id
        WHERE c.id=?`).get(conversationId) as
        { version: number; user_id: number | null; name: string | null; assigned_at: string | null } | undefined;
      if (!winner) throw new Error("Nie znaleziono rozmowy");
      throw new ConversationConflict("Rozmowę przejął już inny agent", {
        assignedUserId: winner.user_id, assignedUserName: winner.name,
        assignedAt: winner.assigned_at, version: winner.version,
      });
    }

    /* Historia przypisań jest osobnym bytem od pola `assigned_user_id`: pole
       mówi, KTO prowadzi teraz, a ta tabela — od kiedy i z czyjej ręki.
       Bez niej ekran przegranego wyścigu nie ma skąd wziąć czasu przejęcia. */
    database.prepare(`INSERT INTO conversation_assignment(conversation_id, assigned_to, assigned_by)
      VALUES (?,?,?)`).run(conversationId, userId, userId);

    const version = expectedVersion + 1;
    logEvent("rozmowa_przejeta", imieAutora(database, userId), null,
      { conversationId, wersjaPrzed: expectedVersion, wersjaPo: version }, undefined, database);

    /* PRZEJĘCIE OTWIERA ROZMOWĘ (§7). Rozmowa, którą ktoś wziął, nie
       jest już `new`; wymaganie osobnego kliknięcia w status robiłoby z niego
       biurokrację, którą agenci zaczną pomijać. Stany końcowe zostają
       nietknięte: przejęcie sprawy zamkniętej jej nie wskrzesza.

       Zapis idzie PO wpisie o przejęciu i to nie jest przypadek: audyt czyta
       się z góry na dół, a status zmieniony przed przejęciem opowiadałby, że
       rozmowa otworzyła się sama, zanim ktokolwiek ją wziął. */
    /* Stan Z KOLUMNY: „nietknięta" jest faktem zapisanym, a nie tym, kto ma
       ruch. Wyliczony powiedziałby „czeka na nas" i przejęcie przestałoby
       zdejmować `new` — rozmowa zostałaby nowa na zawsze. */
    const przedPrzejeciem = statusZapisany(database, conversationId);
    if (przedPrzejeciem === "new") {
      database.prepare("UPDATE conversation SET status='open' WHERE id=?").run(conversationId);
      zapiszZmianeStatusu(database, conversationId, przedPrzejeciem, "open",
        imieAutora(database, userId), userId);
    }
    return { conversationId, assignedUserId: userId, version };
  })();

  /* Zdarzenie do panelu leci PO transakcji: gdyby zapis się wycofał, panel
     dostałby wiadomość o przejęciu, którego nie ma w bazie. */
  publishConversationEvent("assignment.changed", conversationId,
    { assignedUserId: userId, version: wynik.version });
  return wynik;
}

/**
 * Odebranie rozmowy agentowi, który ją prowadzi (§6.2, §19).
 *
 * Powód jest OBOWIĄZKOWY i to jest cała różnica między tą operacją a zwykłym
 * przejęciem. Rozmowa wraca do kolejki albo trafia do wskazanej osoby, a w
 * dzienniku zostaje kto, kiedy, z jakiej wersji na jaką i dlaczego.
 *
 * Bramkę roli trzyma trasa (`autoryzuj`), nie ten serwis — tak samo jak przy
 * domknięciu dostawy. Serwis pilnuje wersji i kompletu zapisu.
 */
export function przekazRozmowe(conversationId: number, autorId: number,
  doUserId: number | null, powod: string, expectedVersion: number,
  database: DatabaseSync = db()) {
  const uzasadnienie = (powod ?? "").trim();
  if (!uzasadnienie) throw new Error("Wymuszone przekazanie wymaga powodu");

  const wynik = transaction(database, () => {
    const result = database.prepare(`UPDATE conversation
      SET assigned_user_id=?, version=version+1, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id=? AND version=?`).run(doUserId, conversationId, expectedVersion);
    if (result.changes === 0) {
      const teraz = database.prepare(`SELECT c.version, u.user_id, u.name FROM conversation c
        LEFT JOIN app_user u ON u.user_id=c.assigned_user_id WHERE c.id=?`).get(conversationId) as
        { version: number; user_id: number | null; name: string | null } | undefined;
      if (!teraz) throw new Error("Nie znaleziono rozmowy");
      throw new ConversationConflict("Rozmowa zmieniła się, zanim doszło przekazanie", {
        assignedUserId: teraz.user_id, assignedUserName: teraz.name, version: teraz.version,
      });
    }

    /* Poprzednie przypisanie się ZAMYKA, a nie znika: historia ma pokazać,
       komu sprawę odebrano, a nie tylko kto ma ją teraz. */
    database.prepare(`UPDATE conversation_assignment SET unassigned_at=
      strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE conversation_id=? AND unassigned_at IS NULL`)
      .run(conversationId);
    if (doUserId !== null) {
      database.prepare(`INSERT INTO conversation_assignment(conversation_id, assigned_to, assigned_by)
        VALUES (?,?,?)`).run(conversationId, doUserId, autorId);
    }

    const version = expectedVersion + 1;
    logEvent("rozmowa_przekazana_wymuszenie", imieAutora(database, autorId), null,
      { conversationId, doUserId, powod: uzasadnienie, wersjaPrzed: expectedVersion, wersjaPo: version },
      undefined, database);
    return { conversationId, assignedUserId: doUserId, version };
  })();

  publishConversationEvent("assignment.changed", conversationId,
    { assignedUserId: doUserId, version: wynik.version });
  return wynik;
}

export function zapiszSzkic(conversationId: number, userId: number, body: string,
  expectedLastMessageId: number | null, expectedVersion: number | null, database: DatabaseSync = db()) {
  return transaction(database, () => {
    /* Po czasie, nie po `id` — ta sama reguła co kontrola świeżości
       w `wysylka.ts`: panel bierze ostatnią wiadomość z osi, a oś stoi
       po czasie. */
    const last = database.prepare(
      "SELECT id FROM message WHERE conversation_id=? ORDER BY sent_at DESC, id DESC LIMIT 1")
      .get(conversationId) as { id: number } | undefined;
    if ((last?.id ?? null) !== expectedLastMessageId) throw new ConversationConflict(
      "Szkic powstał dla nieaktualnej osi rozmowy", { lastMessageId: last?.id ?? null });
    let result;
    if (expectedVersion === null) result = database.prepare(`INSERT INTO conversation_draft
      (conversation_id,body,expected_last_message_id,version,updated_by) VALUES (?,?,?,?,?)
      ON CONFLICT(conversation_id) DO NOTHING`).run(conversationId, body, expectedLastMessageId, 1, userId);
    else result = database.prepare(`UPDATE conversation_draft SET body=?, expected_last_message_id=?,
      version=version+1, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE conversation_id=? AND version=?`).run(body, expectedLastMessageId, userId, conversationId, expectedVersion);
    if (result.changes === 0) {
      const current = database.prepare("SELECT version, updated_by FROM conversation_draft WHERE conversation_id=?")
        .get(conversationId) as { version: number; updated_by: number };
      throw new ConversationConflict("Szkic został zmieniony przez innego agenta", current);
    }
    const version = expectedVersion === null ? 1 : expectedVersion + 1;
    /* Do dziennika idzie DŁUGOŚĆ szkicu, nigdy jego treść: §19 zabrania
       wpuszczać treść wiadomości do ogólnego logu zdarzeń. Sam szkic i tak
       stoi w `conversation_draft`, więc audyt niczego tu nie traci. */
    logEvent("rozmowa_szkic_zapisany", imieAutora(database, userId), null,
      { conversationId, wersjaSzkicu: version, znakow: body.length }, undefined, database);
    return { conversationId, version, expectedLastMessageId };
  })();
}

export function dodajKomentarz(conversationId: number, authorUserId: number, body: string,
  database: DatabaseSync = db()) {
  if (!body.trim()) throw new Error("Komentarz nie może być pusty");
  return transaction(database, () => {
    const id = Number(database.prepare(`INSERT INTO conversation_comment(conversation_id,author_user_id,body)
      VALUES (?,?,?)`).run(conversationId, authorUserId, body.trim()).lastInsertRowid);
    /* Znowu bez treści — komentarz bywa równie wrażliwy co wiadomość klienta,
       a dziennik zdarzeń czyta się przy zupełnie innych sprawach. */
    logEvent("rozmowa_komentarz", imieAutora(database, authorUserId), null,
      { conversationId, komentarzId: id, znakow: body.trim().length },
      undefined, database);
    return { id, conversationId, authorUserId, body: body.trim() };
  })();
}

/**
 * Dopisuje wynik zadania terenowego na oś rozmowy.
 *
 * `message_id` celowo zostaje puste: wynik pracownika jest osobnym faktem,
 * a nie wiadomością klienta — treści klienta nic tu nie nadpisuje.
 *
 * Zapisem zadania steruje `wykonajZadanie` z `zadania-terenowe.ts` i to ono
 * woła tę funkcję wewnątrz swojej transakcji, z bramką własności
 * i `logEvent`.
 */
export function dopiszZdarzenieWyniku(
  conversationId: number,
  zadanieId: number,
  wynik: string,
  database: DatabaseSync = db(),
): void {
  database.prepare(`
    INSERT INTO conversation_event(conversation_id, message_id, event_type, payload)
    VALUES (?, NULL, 'field_task_result', json_object('taskId', ?, 'result', ?))
  `).run(conversationId, zadanieId, wynik);
  /* Wynik z hali ZDEJMUJE `waiting_for_internal`: to na niego rozmowa czekała.
     Bez tego jedyne wyjście z tego statusu byłoby ręczne, a agent musiałby
     pamiętać o kliknięciu, którego nikt od niego nie oczekuje.

     Bez własnej transakcji — `wykonajZadanie` stoi już w swojej, tak samo jak
     synchronizator przy `obudzPrzychodzaca`. Autorem jest HALA, nie agent:
     to jej pomiar zmienił stan sprawy. */
  const przedWynikiem = statusZapisany(database, conversationId);
  if (przedWynikiem === "waiting_for_internal") {
    database.prepare("UPDATE conversation SET status='open', snoozed_until=NULL WHERE id=?")
      .run(conversationId);
    zapiszZmianeStatusu(database, conversationId, przedWynikiem, "open", "hala", undefined);
  }
  publishConversationEvent("warehouse.result", conversationId, { taskId: zadanieId, result: wynik });
}

/**
 * Dopisuje na oś rozmowy ODESŁANIE zadania — czyli brak wyniku.
 *
 * Osobny typ zdarzenia, a nie `field_task_result` z doklejonym zdaniem
 * „nie da się". Oś jest księgą: wpis mówiący „wynik" o zadaniu, które wyniku
 * nie ma, kłamie tak samo jak status `wykonane` na zadaniu odesłanym — a to
 * jest dokładnie ta nieprawda, dla której ta wersja powstała.
 *
 * Skutek dla statusu rozmowy jest TEN SAM co przy wyniku i to nie jest
 * niekonsekwencja: `waiting_for_internal` znaczy „czekamy na halę". Hala
 * odpowiedziała. Że odpowiedziała „nie mam czym", nie zmienia faktu, że
 * czekanie się skończyło i ruch wraca do agenta.
 */
export function dopiszZdarzenieOdeslania(
  conversationId: number,
  zadanieId: number,
  powodKod: string,
  powod: string | null,
  database: DatabaseSync = db(),
): void {
  database.prepare(`
    INSERT INTO conversation_event(conversation_id, message_id, event_type, payload)
    VALUES (?, NULL, 'field_task_returned', json_object('taskId', ?, 'reasonCode', ?, 'reason', ?))
  `).run(conversationId, zadanieId, powodKod, powod);
  const przed = statusZapisany(database, conversationId);
  if (przed === "waiting_for_internal") {
    database.prepare("UPDATE conversation SET status='open', snoozed_until=NULL WHERE id=?")
      .run(conversationId);
    zapiszZmianeStatusu(database, conversationId, przed, "open", "hala", undefined);
  }
  publishConversationEvent("warehouse.returned", conversationId,
    { taskId: zadanieId, reasonCode: powodKod, reason: powod });
}

export type PriorytetRozmowy = "normalny" | "pilny";

/**
 * Ręczna flaga „pilne" (§10.2).
 *
 * Priorytet jest RĘCZNY, bo automat nie ma z czego go wyliczyć: terminu
 * odpowiedzi §26 nie rozstrzygnęło, a bez niego „pilne" znaczyłoby tylko
 * „stare" — i reklamacja z zegarem ustawowym nie wyprzedziłaby zwykłego
 * pytania. Kolejność listy niesie za to czas oczekiwania, więc obie drogi
 * działają naraz: flaga przebija zegar.
 *
 * Zmiana zostawia ślad na osi i w dzienniku, jak każda inna mutacja rozmowy.
 * Nie wymaga prowadzenia rozmowy — „to się pali" wolno powiedzieć o cudzej
 * sprawie, tak samo jak zmienić jej status.
 */
export function ustawPriorytet(
  database: DatabaseSync, conversationId: number, priorytet: PriorytetRozmowy, userId: number,
): { priorytet: PriorytetRozmowy } {
  if (priorytet !== "normalny" && priorytet !== "pilny") {
    throw new Error(`Nieznany priorytet: ${priorytet}. Rozmowa zna „normalny" i „pilny".`);
  }
  const autor = imieAutora(database, userId);
  const wynik = transaction(database, () => {
    const przed = database.prepare("SELECT priorytet FROM conversation WHERE id=?")
      .get(conversationId) as { priorytet: string } | undefined;
    if (!przed) throw new Error("Nie znaleziono rozmowy");
    database.prepare("UPDATE conversation SET priorytet=? WHERE id=?").run(priorytet, conversationId);
    database.prepare(`INSERT INTO conversation_event(conversation_id, message_id, event_type, payload)
      VALUES (?, NULL, 'priority_changed', json_object('z', ?, 'na', ?, 'autor', ?))`)
      .run(conversationId, przed.priorytet, priorytet, autor);
    logEvent("rozmowa_priorytet", autor, null,
      { conversationId, z: przed.priorytet, na: priorytet }, undefined, database);
    return { priorytet };
  })();
  publishConversationEvent("assignment.changed", conversationId, { priorytet });
  return wynik;
}

/**
 * Znacznik „to jest sprawa reklamacyjna".
 *
 * Rozmowę prowadzi się jak reklamację, choć nie ma jej
 * w reklamacjach Allegro.
 *
 * TEJ SPRAWY NIE DA SIĘ ZAŁOŻYĆ W ALLEGRO i to nie jest nasza decyzja:
 * `/sale/issues` w `docs/allegro/swagger.yaml` ma wyłącznie GET. Sprawę
 * posprzedażową otwiera KUPUJĄCY. Sprzedawca może w niej pisać (`/message`)
 * i wydać werdykt (`/status`), ale nie może jej powołać do życia. Przycisk
 * „załóż reklamację" byłby obietnicą, której Allegro nie przyjmie.
 *
 * Znacznik jest więc NASZ i odpowiada na pytanie biura, nie Allegro: „czy tę
 * rozmowę prowadzimy jak reklamację". Zmienia trzy rzeczy i ani jednej
 * więcej — plakietkę w kolejce, sito w kolejce i licznik. Zegara USTAWOWEGO
 * nie dokłada, bo rozmowa go nie ma: termin przy reklamacji przychodzi
 * z Allegro (`decisionDueDate`), a policzony u nas rozjeżdżałby się z tym,
 * który widzi kupujący.
 *
 * PRZEŁĄCZNIK, nie droga w jedną stronę. Agent bierze pytanie za reklamacyjne
 * po pierwszym zdaniu klienta, a po odpowiedzi hali okazuje się, że to pytanie
 * o dobór. Znacznik bez zdejmowania kłamałby w kolejce do końca życia wątku.
 *
 * Nie wymaga prowadzenia rozmowy — ten sam powód co przy priorytecie: „to jest
 * reklamacja" wolno powiedzieć o cudzej sprawie.
 */
export function ustawReklamacyjna(
  database: DatabaseSync, conversationId: number, reklamacyjna: boolean, userId: number,
): { reklamacyjna: boolean } {
  const autor = imieAutora(database, userId);
  const wynik = transaction(database, () => {
    const przed = database.prepare("SELECT reklamacyjna FROM conversation WHERE id=?")
      .get(conversationId) as { reklamacyjna: number } | undefined;
    if (!przed) throw new Error("Nie znaleziono rozmowy");
    database.prepare("UPDATE conversation SET reklamacyjna=? WHERE id=?")
      .run(reklamacyjna ? 1 : 0, conversationId);
    /* Ślad na osi i w dzienniku, jak każda mutacja rozmowy. Zdjęcie znacznika
       jest zdarzeniem tak samo ważnym jak nadanie: „czemu to wypadło z sita
       reklamacyjnego" ma mieć odpowiedź. */
    database.prepare(`INSERT INTO conversation_event(conversation_id, message_id, event_type, payload)
      VALUES (?, NULL, 'reklamacyjna_changed', json_object('na', ?, 'autor', ?))`)
      .run(conversationId, reklamacyjna ? 1 : 0, autor);
    logEvent("rozmowa_reklamacyjna", autor, null,
      { conversationId, na: reklamacyjna }, undefined, database);
    return { reklamacyjna };
  })();
  publishConversationEvent("assignment.changed", conversationId, { reklamacyjna });
  return wynik;
}
