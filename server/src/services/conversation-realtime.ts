import { EventEmitter } from "node:events";

export type ConversationEventType =
  | "message.created"
  | "assignment.changed"
  | "warehouse.result"
  /* Odesłanie zadania z hali. OSOBNY typ, nie `warehouse.result`
     z pustym wynikiem: panel ma pokazać brak odpowiedzi jako brak, a nie jako
     wynik, którego nikt nie zmierzył. */
  | "warehouse.returned"
  /* Decyzja klasyfikatora. Takt rozpoznaje w TLE, więc bez
     zdarzenia plakietka czekałaby na następny ruch w kolejce. */
  | "classification.updated";

export interface ConversationRealtimeEvent {
  id: number;
  type: ConversationEventType;
  conversationId: number;
  data: unknown;
  at: string;
}

const emitter = new EventEmitter();
emitter.setMaxListeners(0);
let sequence = 0;

export function publishConversationEvent(
  type: ConversationEventType, conversationId: number, data: unknown,
): ConversationRealtimeEvent {
  const event = { id: ++sequence, type, conversationId, data, at: new Date().toISOString() };
  emitter.emit("event", event);
  return event;
}

export function onConversationEvent(listener: (event: ConversationRealtimeEvent) => void): () => void {
  emitter.on("event", listener);
  return () => emitter.off("event", listener);
}
