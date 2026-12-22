import { z } from "zod";

const tokenSchema = z
  .string()
  .trim()
  .regex(/^\d{4,20}:[A-Za-z0-9_-]{20,128}$/);
const destination = z.object({
  token: tokenSchema,
  chat: z
    .string()
    .trim()
    .regex(/^(?:-?\d{1,20}|@[a-zA-Z0-9_]{5,32})$/),
});

async function telegram(token, method, body) {
  let response, data;
  try {
    response = await fetch(
      "https://api.telegram.org/bot" + token + "/" + method,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    data = await response.json();
  } catch {
    throw Error("Telegram ist gerade nicht erreichbar.");
  }
  if (response.status === 409)
    throw Error(
      "Der Bot wird bereits abgefragt oder verwendet einen Webhook. Bitte die Chat-ID manuell eingeben.",
    );
  if (!response.ok || !data?.ok)
    throw Error(
      "Telegram hat die Anfrage abgelehnt. Bitte Bot-Token und Chat-Zugriff prüfen.",
    );
  return data.result;
}

export function send({ token, chat }, message) {
  return telegram(token, "sendMessage", {
    chat_id: chat,
    text: message,
    link_preview_options: { is_disabled: true },
  });
}

async function detect(token) {
  // Avoid acknowledging updates, resetting webhooks or changing allowed_updates.
  const updates = await telegram(token, "getUpdates", {
    timeout: 0,
    limit: 100,
  });
  const chats = new Map();
  for (const update of updates) {
    const message = update.message || update.channel_post;
    const chat = message?.chat;
    if (
      !Number.isSafeInteger(chat?.id) ||
      !/^\/(?:start|shopscout)(?:@\w+)?(?:\s|$)/i.test(message.text) ||
      !(message.date >= Date.now() / 1000 - 900)
    )
      continue;
    const id = String(chat.id);
    chats.set(id, {
      id,
      name: String(
        chat.title || chat.first_name || chat.username || "Chat",
      ).slice(0, 100),
    });
  }
  if (!chats.size)
    throw Error(
      "Kein Chat gefunden. Sende dem Bot /start und versuche es erneut oder trage die Chat-ID ein.",
    );
  return { chats: [...chats.values()] };
}

export function telegramSettings(db, deliver) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS telegram_settings (id INTEGER PRIMARY KEY CHECK(id=1), bot TEXT NOT NULL)",
  );
  const current = () =>
    JSON.parse(
      db.prepare("SELECT bot FROM telegram_settings WHERE id=1").get()?.bot ||
        "null",
    );
  const legacy = () =>
    db
      .prepare(
        "SELECT DISTINCT bot FROM watches WHERE bot IS NOT NULL AND bot != 'null'",
      )
      .all();
  function info() {
    const bot = current();
    const previous = legacy();
    const candidate =
      previous.length === 1 ? JSON.parse(previous[0].bot) : null;
    return {
      enabled: !!bot,
      legacy: !!previous.length,
      chat: bot?.chat || candidate?.chat || "",
    };
  }
  function replace(bot) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM telegram_settings");
      if (bot)
        db.prepare("INSERT INTO telegram_settings VALUES(1,?)").run(
          JSON.stringify(bot),
        );
      db.exec("UPDATE watches SET bot=NULL WHERE bot IS NOT NULL");
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return info();
  }
  async function request(data) {
    if (data.action === "telegramInfo") return info();
    if (data.action === "telegramRemove") return replace(null);
    const previous = legacy();
    const saved =
      current() || (previous.length === 1 ? JSON.parse(previous[0].bot) : null);
    const token = tokenSchema.safeParse(data.token || saved?.token).data;
    if (!token) throw Error("Bitte einen gültigen Bot-Token eingeben.");
    if (data.action === "telegramDetect") return detect(token);
    const bot = destination.safeParse({ token, chat: data.chat }).data;
    if (!bot) throw Error("Bitte eine gültige Chat-ID eingeben.");
    if (data.action === "telegramTest") {
      try {
        await deliver(
          bot,
          "ShopScout · Testnachricht\nDie Telegram-Verbindung funktioniert.",
        );
      } catch {
        throw Error(
          "Testnachricht fehlgeschlagen. Prüfe Bot-Token, Chat-ID und Schreibrechte.",
        );
      }
      return { ok: true };
    }
    if (data.action === "telegramSave") return replace(bot);
    throw Error("Unbekannte Aktion.");
  }
  return { request, current, info };
}
