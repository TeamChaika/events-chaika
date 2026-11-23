import {
  allocate,
  readTiers,
  tierUsage,
  orderPriceLines,
  pricingRevision,
  pricingAllocations,
  priceTiersSchema,
  readSchedule,
  readPromos,
  scheduledLines,
  discountedQuote,
  readTicketOptions,
  ticketOption,
  validateTicketSelection,
  categoryLines,
} from "./pricing.mjs";
import { openDatabase } from "./database.mjs";
import { isTelegramChatId, isTelegramChatReference } from "./telegram.mjs";
import { activeDelivery, installTelegramQueue } from "./telegram-queue.mjs";
import { randomBytes, randomUUID } from "node:crypto";

export const token = () => randomBytes(24).toString("hex");
const attemptedTelegram =
  "channel='telegram' AND (attempts>0 OR provider_id IS NOT NULL OR status IN ('sending','sent','unknown'))";
export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export async function openStore(
  path = "./data/events.sqlite",
  databaseUrl,
  pricingMode = "live",
  { initialize = true } = {},
) {
  const db = await openDatabase(path, databaseUrl);
  // Only an explicitly confirmed historical recipient can identify old Telegram messages.
  const legacyChatId = isTelegramChatId(process.env.TELEGRAM_LEGACY_CHAT_ID)
    ? process.env.TELEGRAM_LEGACY_CHAT_ID
    : null;
  const schema = `
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
      venue TEXT NOT NULL, address TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>=0), capacity INTEGER NOT NULL,
      description TEXT NOT NULL, dresscode TEXT NOT NULL, age INTEGER NOT NULL DEFAULT 16,
      published INTEGER NOT NULL DEFAULT 1, sales_open INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS event_telegram_settings (
      event_id TEXT PRIMARY KEY REFERENCES events(id), telegram_chat_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, access_token TEXT NOT NULL UNIQUE, event_id TEXT NOT NULL REFERENCES events(id),
      first_name TEXT NOT NULL, last_name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL,
      quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL, total INTEGER NOT NULL,
      status TEXT NOT NULL, method TEXT NOT NULL, mode TEXT NOT NULL, created_at TEXT NOT NULL,
      paid_at TEXT, expires_at TEXT NOT NULL, buyer_session TEXT NOT NULL, idempotency TEXT NOT NULL, request_hash TEXT NOT NULL,
      operation_id TEXT UNIQUE, payment_url TEXT, qr_url TEXT, webhook_token TEXT NOT NULL,
      merchant_id TEXT, checked_at TEXT, check_attempts INTEGER NOT NULL DEFAULT 0, diagnostic TEXT,
      UNIQUE(buyer_session,idempotency));
    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, order_id TEXT NOT NULL REFERENCES orders(id),
      ordinal INTEGER NOT NULL, used_at TEXT, used_by TEXT, UNIQUE(order_id,ordinal));
    CREATE TABLE IF NOT EXISTS checkin_batches (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), code TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity>0), expected_checked INTEGER NOT NULL,
      entered_at TEXT NOT NULL, ordinals TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS wristband_batches (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), code TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity>0), expected_checked INTEGER NOT NULL,
      issued_at TEXT NOT NULL, actor TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS wristband_batches_order ON wristband_batches(order_id);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, role TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS staff_accounts (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','door')),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL, last_login_at TEXT);
    CREATE TABLE IF NOT EXISTS staff_sessions (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      staff_id TEXT NOT NULL REFERENCES staff_accounts(id));
    CREATE INDEX IF NOT EXISTS staff_sessions_account ON staff_sessions(staff_id);
    CREATE TABLE IF NOT EXISTS outbox (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), channel TEXT NOT NULL,
      kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0, sent_at TEXT, error TEXT, UNIQUE(order_id,channel,kind));
    CREATE TABLE IF NOT EXISTS order_telegram_destinations (
      order_id TEXT PRIMARY KEY REFERENCES orders(id), chat_id TEXT);
    CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, action TEXT NOT NULL, entity TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS payment_accounts (
      id TEXT PRIMARY KEY CHECK(id='livadia'), encrypted_config TEXT NOT NULL,
      firm_name TEXT NOT NULL, merchant_id TEXT NOT NULL, requires_receipt INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legal_documents (
      hash TEXT PRIMARY KEY, slug TEXT NOT NULL, version TEXT NOT NULL, status TEXT NOT NULL,
      title TEXT NOT NULL, acceptance_label TEXT NOT NULL, content TEXT NOT NULL, UNIQUE(slug,version));
    CREATE TABLE IF NOT EXISTS order_acceptances (
      order_id TEXT NOT NULL REFERENCES orders(id), kind TEXT NOT NULL CHECK(kind IN ('terms','consent')),
      document_hash TEXT NOT NULL REFERENCES legal_documents(hash), accepted_at TEXT NOT NULL,
      buyer_session TEXT NOT NULL, PRIMARY KEY(order_id,kind));
    CREATE TABLE IF NOT EXISTS sms_consents (
      order_id TEXT PRIMARY KEY REFERENCES orders(id), phone TEXT NOT NULL,
      document_hash TEXT NOT NULL REFERENCES legal_documents(hash), accepted_at TEXT NOT NULL,
      buyer_session TEXT NOT NULL, unsubscribe_token TEXT NOT NULL UNIQUE, withdrawn_at TEXT);
    CREATE INDEX IF NOT EXISTS sms_consents_phone ON sms_consents(phone,withdrawn_at);
    CREATE TABLE IF NOT EXISTS team_members (
      telegram_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, username TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
      status TEXT NOT NULL CHECK(status IN ('pending','active','blocked')), created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_sessions (
      id TEXT PRIMARY KEY, telegram_id TEXT NOT NULL REFERENCES team_members(telegram_id), expires_at BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS promotion_events (
      event_id TEXT PRIMARY KEY REFERENCES events(id), slug TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS promotion_sources (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS promotion_links (
      id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), source_id TEXT NOT NULL REFERENCES promotion_sources(id),
      slug TEXT NOT NULL, placement TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(event_id,slug));
    CREATE INDEX IF NOT EXISTS orders_event ON orders(event_id,status);
    CREATE INDEX IF NOT EXISTS tickets_order ON tickets(order_id);`;
  const initializeSchema = () =>
    db.transaction(async () => {
      const hadDestinations =
        db.kind === "postgres"
          ? (
              await db.get(
                "SELECT to_regclass('order_telegram_destinations') AS name",
              )
            ).name
          : await db.get(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='order_telegram_destinations'",
            );
      await db.exec(
        db.kind === "postgres"
          ? schema
              .replace("expires_at INTEGER", "expires_at BIGINT")
              .replace("next_at INTEGER", "next_at BIGINT")
              .replace(
                "CREATE TABLE IF NOT EXISTS outbox (",
                "CREATE TABLE IF NOT EXISTS outbox (sequence BIGSERIAL UNIQUE,",
              )
          : schema,
      );
      if (db.kind === "postgres") {
        await db.exec(
          "ALTER TABLE events ADD COLUMN IF NOT EXISTS hero_image TEXT NOT NULL DEFAULT '/assets/red-moon.png'",
        );
        await db.exec(
          "CREATE TABLE IF NOT EXISTS media (filename TEXT PRIMARY KEY, mime TEXT NOT NULL, content BYTEA NOT NULL, created_at TEXT NOT NULL)",
        );
        // The backend owns a private Supabase schema. Public API roles have no grants.
        const namespace = await db.get(
          "SELECT current_schema() AS name, current_user AS role",
        );
        if (namespace.name === "chaika_events") {
          const role = '"' + namespace.role.replaceAll('"', '""') + '"';
          for (const table of [
            "events",
            "event_telegram_settings",
            "orders",
            "tickets",
            "checkin_batches",
            "wristband_batches",
            "sessions",
            "staff_accounts",
            "staff_sessions",
            "outbox",
            "order_telegram_destinations",
            "audit",
            "payment_accounts",
            "media",
            "legal_documents",
            "order_acceptances",
            "sms_consents",
            "team_members",
            "team_sessions",
            "promotion_events",
            "promotion_sources",
            "promotion_links",
          ]) {
            await db.exec(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
              DROP POLICY IF EXISTS events_backend ON ${table};
              CREATE POLICY events_backend ON ${table} FOR ALL TO ${role} USING (true) WITH CHECK (true);`);
          }
        }
      } else if (
        !(await db.all("PRAGMA table_info(events)")).some(
          (column) => column.name === "hero_image",
        )
      ) {
        await db.exec(
          "ALTER TABLE events ADD COLUMN hero_image TEXT NOT NULL DEFAULT '/assets/red-moon.png'",
        );
      }
      if (
        db.kind === "postgres" ||
        !(await db.all("PRAGMA table_info(events)")).some(
          (c) => c.name === "price_tiers",
        )
      )
        await db.exec(
          `ALTER TABLE events ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}price_tiers TEXT`,
        );
      const deliveryColumns = [
        ["provider_id", "TEXT"],
        ["provider_status", "INTEGER"],
        ["status_attempts", "INTEGER NOT NULL DEFAULT 0"],
      ];
      for (const [name, type] of [
        ["payment_account", "TEXT NOT NULL DEFAULT 'default'"],
        ["layout", "TEXT NOT NULL DEFAULT 'default'"],
        ["contact_phone", "TEXT NOT NULL DEFAULT ''"],
      ]) {
        if (
          db.kind === "postgres" ||
          !(await db.all("PRAGMA table_info(events)")).some(
            (c) => c.name === name,
          )
        )
          await db.exec(
            `ALTER TABLE events ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}${name} ${type}`,
          );
      }
      for (const name of ["price_schedule", "promo_codes", "ticket_options"]) {
        if (
          db.kind === "postgres" ||
          !(await db.all("PRAGMA table_info(events)")).some(
            (c) => c.name === name,
          )
        )
          await db.exec(
            `ALTER TABLE events ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}${name} TEXT`,
          );
      }
      if (
        db.kind === "postgres" ||
        !(await db.all("PRAGMA table_info(team_members)")).some(
          (c) => c.name === "access_group_id",
        )
      )
        await db.exec(
          `ALTER TABLE team_members ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}access_group_id TEXT`,
        );
      const orderColumns = [
        ["ticket_option", "TEXT NOT NULL DEFAULT ''"],
        ["ticket_label", "TEXT NOT NULL DEFAULT ''"],
        ["payment_account", "TEXT NOT NULL DEFAULT 'default'"],
        ["price_breakdown", "TEXT"],
        ["discount_snapshot", "TEXT"],
        ["is_test", "INTEGER NOT NULL DEFAULT 0"],
        ["voided_at", "TEXT"],
        ["void_reason", "TEXT"],
        ["source_link_id", "TEXT REFERENCES promotion_links(id)"],
        ["first_source_link_id", "TEXT REFERENCES promotion_links(id)"],
        ["source_label", "TEXT"],
        ["source_path", "TEXT"],
        ["source_consent_version", "TEXT"],
        ["source_consent_at", "TEXT"],
      ];
      const existingOrders =
        db.kind === "sqlite" ? await db.all("PRAGMA table_info(orders)") : [];
      for (const [name, type] of orderColumns) {
        if (
          db.kind === "postgres" ||
          !existingOrders.some((column) => column.name === name)
        )
          await db.exec(
            `ALTER TABLE orders ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}${name} ${type}`,
          );
      }
      const existing =
        db.kind === "sqlite" ? await db.all("PRAGMA table_info(outbox)") : [];
      for (const [name, type] of deliveryColumns) {
        if (
          db.kind === "postgres" ||
          !existing.some((column) => column.name === name)
        )
          await db.exec(
            `ALTER TABLE outbox ADD COLUMN ${db.kind === "postgres" ? "IF NOT EXISTS " : ""}${name} ${type}`,
          );
      }
      if (!hadDestinations) {
        // Old sends recorded only the message ID. Never pair it with a guessed chat.
        await db.run(
          `INSERT INTO order_telegram_destinations(order_id,chat_id)
           SELECT DISTINCT order_id,? FROM outbox WHERE ${attemptedTelegram}`,
          legacyChatId,
        );
        if (isTelegramChatReference(process.env.TELEGRAM_CHAT_ID))
          await db.run(
            `INSERT OR IGNORE INTO order_telegram_destinations(order_id,chat_id)
             SELECT DISTINCT order_id,? FROM outbox WHERE channel='telegram'`,
            process.env.TELEGRAM_CHAT_ID,
          );
      } else if (legacyChatId) {
        await db.run(
          "UPDATE order_telegram_destinations SET chat_id=? WHERE chat_id IS NULL",
          legacyChatId,
        );
      }
      await installTelegramQueue(db);
    });
  try {
    if (initialize) await initializeSchema();
    else await db.get("SELECT 1 FROM events LIMIT 1");
  } catch (error) {
    await db.close();
    throw error;
  }
  const { get, all, run, transaction } = db;
  const audit = async (action, entity, actor = "system") =>
    await run(
      "INSERT INTO audit VALUES (?,?,?,?,?)",
      randomUUID(),
      action,
      entity,
      actor,
      new Date().toISOString(),
    );
  const reserved = async (id) =>
    (
      await get(
        "SELECT COALESCE(SUM(CASE WHEN o.voided_at IS NULL THEN o.quantity ELSE (SELECT COUNT(*) FROM tickets t WHERE t.order_id=o.id AND t.used_at IS NOT NULL) END),0) AS count FROM orders o WHERE o.event_id=? AND o.status IN ('creating','pending','unknown','paid')",
        id,
      )
    ).count;
  const pricingOrders = (id, excludeId = "") =>
    all(
      "SELECT id,quantity,unit_price,total,status,price_breakdown FROM orders WHERE event_id=? AND id!=? AND mode=? AND is_test=0 AND voided_at IS NULL AND method!='invite' AND status IN ('creating','pending','unknown','paid') ORDER BY created_at,id",
      id,
      excludeId,
      pricingMode,
    );
  // Usage comes from frozen orders, so editing or re-adding a code cannot reset it.
  const promoUsage = async (id, excludeId = "") => {
    const rows = await all(
      "SELECT quantity,status,discount_snapshot FROM orders WHERE event_id=? AND id!=? AND mode=? AND is_test=0 AND method!='invite' AND discount_snapshot IS NOT NULL AND (status IN ('paid','paid_review') OR (voided_at IS NULL AND status IN ('creating','pending','unknown')))",
      id,
      excludeId,
      pricingMode,
    );
    const usage = {};
    for (const row of rows) {
      const promo = JSON.parse(row.discount_snapshot);
      const counts = (usage[promo.code] ||= {
        paid_orders: 0,
        held_orders: 0,
        paid_tickets: 0,
        held_tickets: 0,
      });
      const state = ["paid", "paid_review"].includes(row.status)
        ? "paid"
        : "held";
      counts[`${state}_orders`]++;
      counts[`${state}_tickets`] += promo.discounted_quantity ?? row.quantity;
    }
    return usage;
  };
  const quote = async (id, quantity, promoCode = "", optionId = "", items) => {
    const e = await get("SELECT * FROM events WHERE id=?", id);
    if (!e) throw new AppError(404, "Мероприятие не найдено");
    const tiers = readTiers(e.price_tiers);
    const lines = tiers
      ? allocate(tiers, tierUsage(tiers, await pricingOrders(id)), quantity)
      : [{ quantity, unit_price: e.price, total: e.price * quantity }];
    const promo = promoCode
      ? readPromos(e.promo_codes).find(
          (row) => row.code === promoCode && row.active,
        )
      : null;
    if (promoCode && !promo)
      throw new AppError(
        400,
        "Промокод не найден или отключён для этого мероприятия",
        "PROMO_INVALID",
      );
    let eligible = quantity;
    if (promo) {
      const at = Date.now();
      if (
        (promo.starts_at && at < Date.parse(promo.starts_at)) ||
        (promo.ends_at && at >= Date.parse(promo.ends_at))
      )
        throw new AppError(
          400,
          "Промокод не действует в это время",
          "PROMO_INVALID",
        );
      if (promo.max_uses !== null) {
        const usage = (await promoUsage(id))[promo.code];
        const used =
          (usage?.[`paid_${promo.limit_scope}`] || 0) +
          (usage?.[`held_${promo.limit_scope}`] || 0);
        const available = promo.max_uses - used;
        if (available <= 0)
          throw new AppError(
            400,
            "Лимит промокода исчерпан или зарезервирован в неоплаченных заказах",
            "PROMO_INVALID",
          );
        if (promo.limit_scope === "tickets")
          eligible = Math.min(quantity, available);
      }
    }
    let categories;
    try {
      validateTicketSelection(quantity, optionId, items);
      const scheduled = scheduledLines(lines, readSchedule(e.price_schedule));
      if (items !== undefined) categories = categoryLines(e, scheduled, items);
      else {
        const option = ticketOption(e, optionId);
        categories = {
          lines: scheduled.map((line) => {
            const unit_price = line.unit_price + (option?.surcharge || 0);
            return { ...line, unit_price, total: unit_price * line.quantity };
          }),
          ticket_option: option?.id || "",
          ticket_label: option?.label || "",
        };
      }
    } catch (error) {
      throw new AppError(400, error.message, "TICKET_OPTION_INVALID");
    }
    try {
      return {
        ...discountedQuote(quantity, categories.lines, promo, eligible),
        ticket_option: categories.ticket_option,
        ticket_label: categories.ticket_label,
      };
    } catch (error) {
      throw new AppError(400, error.message, "PROMO_INVALID");
    }
  };
  const event = async (id) => {
    const e = await get(
      "SELECT e.*,a.slug AS public_slug FROM events e LEFT JOIN promotion_events a ON a.event_id=e.id WHERE e.id=?",
      id,
    );
    if (!e) return null;
    const tiers = readTiers(e.price_tiers);
    const { promo_codes: _privatePromos, ...publicEvent } = e;
    return {
      ...publicEvent,
      base_price: e.price,
      ticket_options: readTicketOptions(e.ticket_options),
      price_tiers: tiers,
      has_price_schedule: readSchedule(e.price_schedule).length > 0,
      price: (await quote(id, 1)).total,
      available: Math.max(0, e.capacity - (await reserved(id))),
    };
  };
  const adminEvent = async (id) => {
    const data = await event(id);
    if (!data) return null;
    const settings = await get(
      "SELECT telegram_chat_id FROM event_telegram_settings WHERE event_id=?",
      id,
    );
    return { ...data, telegram_chat_id: settings?.telegram_chat_id ?? null };
  };
  const setEventChat = async (id, chatId) => {
    if (chatId === undefined) return;
    if (chatId === null)
      await run("DELETE FROM event_telegram_settings WHERE event_id=?", id);
    else
      await run(
        "INSERT INTO event_telegram_settings(event_id,telegram_chat_id) VALUES (?,?) ON CONFLICT(event_id) DO UPDATE SET telegram_chat_id=excluded.telegram_chat_id",
        id,
        chatId,
      );
  };
  const pricingOverview = async (id) =>
    transaction(async () => {
      const e = await get("SELECT * FROM events WHERE id=?", id);
      if (!e) throw new AppError(404, "Мероприятие не найдено");
      const tiers = readTiers(e.price_tiers) || [
        { up_to: null, price: e.price },
      ];
      const allocations = pricingAllocations(tiers, await pricingOrders(id));
      return {
        revision: pricingRevision(e),
        capacity: e.capacity,
        occupied: Number(await reserved(id)),
        schedule: readSchedule(e.price_schedule),
        promos: readPromos(e.promo_codes),
        promo_usage: await promoUsage(id),
        tiers: tiers.map((tier, index) => {
          let paid = 0,
            held = 0;
          for (const { order, lines } of allocations) {
            for (const line of lines)
              if (line.tier === index) {
                if (order.status === "paid") paid += line.quantity;
                else held += line.quantity;
              }
          }
          return {
            quantity:
              (tier.up_to ?? e.capacity) - (tiers[index - 1]?.up_to || 0),
            price: tier.price,
            paid,
            reserved: held,
          };
        }),
      };
    });
  const updatePricing = async (id, input, actor) =>
    transaction(async () => {
      const before = await pricingOverview(id);
      if (input.revision !== before.revision)
        throw new AppError(
          409,
          "Настройки уже изменены. Обновите данные и внесите правки заново.",
          "PRICING_STALE",
        );
      if (input.tiers.length !== before.tiers.length)
        throw new AppError(
          400,
          "Редактируйте количество и цену существующих ступеней.",
        );
      const capacity = input.tiers.reduce((n, tier) => n + tier.quantity, 0);
      if (capacity < before.occupied)
        throw new AppError(
          409,
          `Всего занято ${before.occupied} мест, включая пригласительные. Увеличьте количество билетов.`,
          "PRICING_CAPACITY",
        );
      input.tiers.forEach((tier, index) => {
        const occupied =
          before.tiers[index].paid + before.tiers[index].reserved;
        if (tier.quantity < occupied)
          throw new AppError(
            409,
            `В ступени ${index + 1} уже продано и зарезервировано ${occupied} билетов. Количество не может быть меньше.`,
            "PRICING_CAPACITY",
          );
      });
      let upper = 0;
      const tiers =
        input.tiers.length === 1
          ? null
          : priceTiersSchema.parse(
              input.tiers.map((tier, index) => {
                upper += tier.quantity;
                return {
                  up_to: index === input.tiers.length - 1 ? null : upper,
                  price: tier.price,
                };
              }),
            );
      const e = await get("SELECT * FROM events WHERE id=?", id);
      const schedule = input.schedule ?? before.schedule;
      const promos = input.promos ?? before.promos;
      if (
        JSON.stringify(input.tiers) ===
          JSON.stringify(
            before.tiers.map(({ quantity, price }) => ({ quantity, price })),
          ) &&
        JSON.stringify(schedule) === JSON.stringify(before.schedule) &&
        JSON.stringify(promos) === JSON.stringify(before.promos)
      )
        return before;
      const oldTiers = readTiers(e.price_tiers);
      if (oldTiers) {
        for (const { order, lines } of pricingAllocations(
          oldTiers,
          await pricingOrders(id),
        )) {
          if (!order.price_breakdown)
            await run(
              "UPDATE orders SET price_breakdown=? WHERE id=?",
              JSON.stringify(lines),
              order.id,
            );
        }
      }
      await run(
        "UPDATE events SET price=?,capacity=?,price_tiers=?,price_schedule=?,promo_codes=? WHERE id=?",
        input.tiers[0].price,
        capacity,
        tiers ? JSON.stringify(tiers) : null,
        JSON.stringify(schedule),
        JSON.stringify(promos),
        id,
      );
      await audit(
        JSON.stringify({
          action: "pricing_update",
          before: before.tiers.map(({ quantity, price }) => ({
            quantity,
            price,
          })),
          after: input.tiers,
          schedule_before: before.schedule,
          schedule_after: schedule,
          promos_before: before.promos,
          promos_after: promos,
        }),
        id,
        actor,
      );
      return pricingOverview(id);
    });
  // One destination for every outbox stage of the order. Bind before the first send,
  // so even a timeout, a restart or an administrator changing the event cannot reroute it.
  const pinTelegramChat = (orderId) =>
    transaction(async () => {
      const destination = await get(
        "SELECT chat_id FROM order_telegram_destinations WHERE order_id=?",
        orderId,
      );
      if (destination) return destination;
      const legacy = await get(
        `SELECT id FROM outbox WHERE order_id=? AND ${attemptedTelegram} LIMIT 1`,
        orderId,
      );
      const settings = await get(
        "SELECT s.telegram_chat_id FROM orders o LEFT JOIN event_telegram_settings s ON s.event_id=o.event_id WHERE o.id=?",
        orderId,
      );
      const chatId = legacy
        ? legacyChatId
        : (settings?.telegram_chat_id ?? process.env.TELEGRAM_CHAT_ID);
      if (!legacy && !isTelegramChatReference(chatId)) return null;
      // A legacy attempt without its original chat ID cannot safely reuse a message ID.
      await run(
        "INSERT INTO order_telegram_destinations(order_id,chat_id) VALUES (?,?)",
        orderId,
        chatId,
      );
      return { chat_id: chatId };
    });
  const enqueue = async (id, kind) => {
    await pinTelegramChat(id);
    for (const ch of ["created", "review"].includes(kind)
      ? ["telegram"]
      : ["email", "sms", "telegram"])
      await run(
        "INSERT OR IGNORE INTO outbox(id,order_id,channel,kind) VALUES (?,?,?,?)",
        randomUUID(),
        id,
        ch,
        kind,
      );
  };
  const issue = async (id) => {
    const o = await get("SELECT * FROM orders WHERE id=?", id);
    if (!o || o.status !== "paid")
      throw new AppError(409, "Заказ ещё не оплачен");
    if (o.voided_at) return;
    for (let i = 1; i <= o.quantity; i++)
      await run(
        "INSERT OR IGNORE INTO tickets(id,code,order_id,ordinal) VALUES (?,?,?,?)",
        randomUUID(),
        token(),
        id,
        i,
      );
    await enqueue(id, "tickets");
  };
  const markPaid = async (id) =>
    await transaction(async () => {
      const o = await get("SELECT * FROM orders WHERE id=?", id);
      if (!o) throw new AppError(404, "Заказ не найден");
      if (o.voided_at) {
        // A duplicate/late bank confirmation must never restore voided tickets.
        await run(
          "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,?) WHERE id=?",
          new Date().toISOString(),
          id,
        );
        return;
      }
      // A late confirmed payment needs operator reconciliation when its seats were released.
      if (
        ["expired", "cancelled", "failed"].includes(o.status) &&
        (await event(o.event_id)).available < o.quantity
      ) {
        await run(
          "UPDATE orders SET status='paid_review',paid_at=?,diagnostic='Оплата после освобождения мест: требуется проверка вместимости' WHERE id=?",
          new Date().toISOString(),
          id,
        );
        await enqueue(id, "review");
        return;
      }
      if (
        ["expired", "cancelled", "failed"].includes(o.status) &&
        !o.is_test &&
        o.mode === pricingMode &&
        o.method !== "invite"
      ) {
        const priceEvent = await get(
          "SELECT price_tiers,capacity,promo_codes FROM events WHERE id=?",
          o.event_id,
        );
        if (o.discount_snapshot) {
          const snapshot = JSON.parse(o.discount_snapshot);
          const promo =
            readPromos(priceEvent.promo_codes).find(
              (p) => p.code === snapshot.code,
            ) || snapshot;
          if (promo.max_uses != null) {
            const scope = promo.limit_scope || "orders";
            const usage = (await promoUsage(o.event_id, o.id))[snapshot.code];
            const used =
              (usage?.[`paid_${scope}`] || 0) + (usage?.[`held_${scope}`] || 0);
            const amount =
              scope === "orders"
                ? 1
                : (snapshot.discounted_quantity ?? o.quantity);
            if (used + amount > promo.max_uses) {
              await run(
                "UPDATE orders SET status='paid_review',paid_at=?,diagnostic='Поздняя оплата: лимит промокода уже занят, требуется проверка' WHERE id=?",
                new Date().toISOString(),
                id,
              );
              await enqueue(id, "review");
              return;
            }
          }
        }
        const tiers = readTiers(priceEvent.price_tiers);
        if (tiers) {
          const used = tierUsage(tiers, await pricingOrders(o.event_id, o.id));
          const lines = o.price_breakdown
            ? orderPriceLines(o)
            : allocate(tiers, used, o.quantity);
          const unavailable = lines.some((line) => {
            const upper = tiers[line.tier]?.up_to ?? priceEvent.capacity;
            const quantity = lines
              .filter((l) => l.tier === line.tier)
              .reduce((n, l) => n + l.quantity, 0);
            return (
              !tiers[line.tier] ||
              used[line.tier] + quantity >
                upper - (tiers[line.tier - 1]?.up_to || 0)
            );
          });
          if (
            unavailable ||
            lines.reduce((sum, line) => sum + line.total, 0) !== o.total
          ) {
            await run(
              "UPDATE orders SET status='paid_review',paid_at=?,diagnostic='Поздняя оплата: ценовая ступень уже занята, требуется проверка' WHERE id=?",
              new Date().toISOString(),
              id,
            );
            await enqueue(id, "review");
            return;
          }
          if (!o.price_breakdown)
            await run(
              "UPDATE orders SET price_breakdown=? WHERE id=?",
              JSON.stringify(lines),
              id,
            );
        }
      }
      if (o.status === "paid_review") return;
      await run(
        "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,?),diagnostic=NULL WHERE id=?",
        new Date().toISOString(),
        id,
      );
      await issue(id);
    });
  const attendance = async (eventId, allowTest = false) => {
    const counts = await get(
      "SELECT COUNT(*) AS issued,COALESCE(SUM(CASE WHEN t.used_at IS NOT NULL THEN 1 ELSE 0 END),0) AS checked FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.event_id=? AND o.status='paid' AND o.is_test=0 AND (o.voided_at IS NULL OR t.used_at IS NOT NULL) AND (?=1 OR o.mode='live')",
      eventId,
      allowTest ? 1 : 0,
    );
    return { ...counts, remaining: counts.issued - counts.checked };
  };
  const orderAttendance = async (orderId) => {
    const counts = await get(
      "SELECT COUNT(*) AS issued,COALESCE(SUM(CASE WHEN used_at IS NOT NULL THEN 1 ELSE 0 END),0) AS checked FROM tickets WHERE order_id=?",
      orderId,
    );
    return { ...counts, remaining: counts.issued - counts.checked };
  };
  // Same counter shape as entry scanning; handouts live in their own ledger.
  const orderWristbands = async (orderId) => {
    const counts = await get(
      "SELECT (SELECT COUNT(*) FROM tickets WHERE order_id=?) AS issued, COALESCE(SUM(quantity),0) AS checked FROM wristband_batches WHERE order_id=?",
      orderId,
      orderId,
    );
    return { ...counts, remaining: counts.issued - counts.checked };
  };
  const wristbandSummary = async (eventId, allowTest = false) => {
    const counts = await get(
      "SELECT CAST(COALESCE(SUM((SELECT COUNT(*) FROM tickets t WHERE t.order_id=o.id)),0) AS BIGINT) AS issued, CAST(COALESCE(SUM((SELECT COALESCE(SUM(w.quantity),0) FROM wristband_batches w WHERE w.order_id=o.id)),0) AS BIGINT) AS checked FROM orders o WHERE o.event_id=? AND o.status='paid' AND o.voided_at IS NULL AND o.is_test=0 AND (?=1 OR o.mode='live')",
      eventId,
      allowTest ? 1 : 0,
    );
    return { ...counts, remaining: counts.issued - counts.checked };
  };
  const searchTickets = async (eventId, query, allowTest = false) => {
    const normalized = query.trim().toLowerCase().replaceAll("ё", "е");
    const byPhone = /^[+\d\s()-]+$/.test(normalized);
    const lower = db.kind === "postgres" ? "LOWER" : "unicode_lower";
    const nameColumn = `REPLACE(${lower}(o.first_name || ' ' || o.last_name),'ё','е')`;
    let parts;
    if (byPhone) {
      let digits = normalized.replace(/\D/g, "");
      if (digits.length < 4)
        throw new AppError(400, "Введите не менее 4 цифр телефона");
      if (digits.length === 11 && /^[78]/.test(digits))
        digits = digits.slice(1);
      parts = [digits];
    } else {
      if ((normalized.match(/\p{L}/gu) || []).length < 2)
        throw new AppError(400, "Введите не менее 2 букв имени или фамилии");
      parts = normalized.split(/\s+/);
    }
    const column = byPhone ? "o.phone" : nameColumn;
    const patterns = parts.map(
      (part) => "%" + part.replace(/[!%_]/g, (c) => "!" + c) + "%",
    );
    const orders = await all(
      `SELECT o.id,o.first_name,o.last_name,o.phone,o.method,o.mode,o.ticket_label FROM orders o WHERE o.event_id=? AND o.status='paid' AND o.voided_at IS NULL AND o.is_test=0 AND (?=1 OR o.mode='live') AND EXISTS (SELECT 1 FROM tickets t WHERE t.order_id=o.id) AND ${parts.map(() => `${column} LIKE ? ESCAPE '!'`).join(" AND ")} ORDER BY o.created_at DESC,o.id LIMIT 21`,
      eventId,
      allowTest ? 1 : 0,
      ...patterns,
    );
    const more = orders.length > 20;
    orders.splice(20);
    if (!orders.length) return { orders: [], more: false };
    const tickets = await all(
      `SELECT order_id,code,ordinal,used_at FROM tickets WHERE order_id IN (${orders.map(() => "?").join(",")}) ORDER BY ordinal`,
      ...orders.map((o) => o.id),
    );
    return {
      more,
      orders: orders.map((o) => {
        const groupTickets = tickets.filter((t) => t.order_id === o.id);
        const checked = groupTickets.filter((t) => t.used_at).length;
        return {
          ...o,
          group: {
            issued: groupTickets.length,
            checked,
            remaining: groupTickets.length - checked,
          },
          tickets: groupTickets.map(({ code, ordinal, used_at }) => ({
            code,
            ordinal,
            used_at,
          })),
        };
      }),
    };
  };
  const ticketForCheckin = async (code, eventId, allowTest) => {
    const t = await get(
      `SELECT t.*,o.event_id,o.status,o.mode,o.is_test,o.voided_at,o.first_name,o.last_name,o.phone,o.method,o.ticket_label,e.title FROM tickets t JOIN orders o ON o.id=t.order_id JOIN events e ON e.id=o.event_id WHERE t.code=?`,
      code,
    );
    if (!t) throw new AppError(404, "Билет не найден");
    if (t.voided_at)
      throw new AppError(409, "Билет аннулирован. Проход запрещён");
    if (t.is_test || (!allowTest && t.mode !== "live"))
      throw new AppError(409, "Тестовый билет не даёт права прохода");
    if (t.event_id !== eventId)
      throw new AppError(409, "Билет на другое мероприятие");
    if (t.status !== "paid") throw new AppError(409, "Билет недействителен");
    return t;
  };
  const previewCheckin = async (code, eventId, allowTest = false) =>
    transaction(async () => {
      const t = await ticketForCheckin(code, eventId, allowTest);
      return { ...t, group: await orderAttendance(t.order_id) };
    });
  const previewWristbands = async (code, eventId, allowTest = false) =>
    transaction(async () => {
      const t = await ticketForCheckin(code, eventId, allowTest);
      return { ...t, group: await orderWristbands(t.order_id) };
    });
  const issueWristbands = async (
    code,
    eventId,
    quantity,
    expectedChecked,
    requestId,
    actor,
    allowTest = false,
  ) =>
    transaction(async () => {
      const t = await ticketForCheckin(code, eventId, allowTest);
      const previous = await get(
        "SELECT * FROM wristband_batches WHERE id=?",
        requestId,
      );
      if (
        previous &&
        (previous.order_id !== t.order_id ||
          previous.code !== code ||
          previous.quantity !== quantity ||
          previous.expected_checked !== expectedChecked)
      )
        throw new AppError(
          409,
          "Этот запрос уже использован для другой выдачи браслетов",
        );
      if (!previous) {
        const group = await orderWristbands(t.order_id);
        if (group.checked !== expectedChecked)
          throw new AppError(
            409,
            "Количество выданных браслетов изменилось. Обновите данные заказа.",
          );
        if (
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity > group.remaining
        )
          throw new AppError(
            409,
            `Можно выдать не более ${group.remaining} браслетов`,
          );
        await run(
          "INSERT INTO wristband_batches(id,order_id,code,quantity,expected_checked,issued_at,actor) VALUES (?,?,?,?,?,?,?)",
          requestId,
          t.order_id,
          code,
          quantity,
          expectedChecked,
          new Date().toISOString(),
          actor,
        );
        await audit(
          JSON.stringify({
            action: "wristbands_issued",
            quantity,
            request_id: requestId,
          }),
          t.order_id,
          actor,
        );
      }
      const batch =
        previous ||
        (await get("SELECT * FROM wristband_batches WHERE id=?", requestId));
      return {
        ...t,
        accepted: true,
        admitted: batch.quantity,
        used_at: batch.issued_at,
        replayed: Boolean(previous),
        group: await orderWristbands(t.order_id),
      };
    });
  const checkinGroup = async (
    code,
    eventId,
    quantity,
    expectedChecked,
    requestId,
    actor,
    allowTest = false,
  ) =>
    transaction(async () => {
      const t = await ticketForCheckin(code, eventId, allowTest);
      const previous = await get(
        "SELECT * FROM checkin_batches WHERE id=?",
        requestId,
      );
      if (previous) {
        if (
          previous.order_id !== t.order_id ||
          previous.code !== code ||
          previous.quantity !== quantity ||
          previous.expected_checked !== expectedChecked
        )
          throw new AppError(
            409,
            "Этот запрос уже использован для другого прохода",
          );
        return {
          ...t,
          accepted: true,
          admitted: previous.quantity,
          ordinals: JSON.parse(previous.ordinals),
          used_at: previous.entered_at,
          replayed: true,
          group: await orderAttendance(t.order_id),
        };
      }
      const group = await orderAttendance(t.order_id);
      if (group.checked !== expectedChecked)
        throw new AppError(
          409,
          "Количество вошедших изменилось. Обновите данные заказа перед подтверждением.",
        );
      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > group.remaining
      )
        throw new AppError(
          409,
          `Можно пропустить не более ${group.remaining} гостей`,
        );
      const available = await all(
        "SELECT id,ordinal FROM tickets WHERE order_id=? AND used_at IS NULL ORDER BY CASE WHEN code=? THEN 0 ELSE 1 END,ordinal LIMIT ?",
        t.order_id,
        code,
        quantity,
      );
      const enteredAt = new Date().toISOString();
      for (const ticket of available) {
        await run(
          "UPDATE tickets SET used_at=?,used_by=? WHERE id=? AND used_at IS NULL",
          enteredAt,
          actor,
          ticket.id,
        );
        await audit("checkin", ticket.id, actor);
      }
      const ordinals = available.map((ticket) => ticket.ordinal);
      await run(
        "INSERT INTO checkin_batches(id,order_id,code,quantity,expected_checked,entered_at,ordinals) VALUES (?,?,?,?,?,?,?)",
        requestId,
        t.order_id,
        code,
        quantity,
        expectedChecked,
        enteredAt,
        JSON.stringify(ordinals),
      );
      return {
        ...t,
        accepted: true,
        admitted: quantity,
        ordinals,
        used_at: enteredAt,
        replayed: false,
        group: await orderAttendance(t.order_id),
      };
    });
  const checkin = async (code, eventId, actor, allowTest = false) =>
    await transaction(async () => {
      const t = await ticketForCheckin(code, eventId, allowTest);
      if (t.used_at)
        return {
          accepted: false,
          ...t,
          group: await orderAttendance(t.order_id),
        };
      const now = new Date().toISOString();
      await run(
        "UPDATE tickets SET used_at=?,used_by=? WHERE id=? AND used_at IS NULL",
        now,
        actor,
        t.id,
      );
      await audit("checkin", t.id, actor);
      return {
        ...t,
        accepted: true,
        used_at: now,
        group: await orderAttendance(t.order_id),
      };
    });
  const manageOrder = async (id, { action, reason, isTest }, actor) =>
    transaction(async () => {
      const order = await get("SELECT * FROM orders WHERE id=?", id);
      if (!order) throw new AppError(404, "Заказ не найден");
      if (action === "void") {
        if (order.voided_at) return order;
        if (["creating", "pending", "unknown"].includes(order.status))
          throw new AppError(
            409,
            "Сначала дождитесь результата оплаты или перепроверьте её. Заказ ещё обрабатывается",
          );
        await run(
          "UPDATE orders SET voided_at=?,void_reason=? WHERE id=?",
          new Date().toISOString(),
          reason,
          id,
        );
      } else {
        if (Boolean(order.is_test) === isTest) return order;
        await run("UPDATE orders SET is_test=? WHERE id=?", isTest ? 1 : 0, id);
      }
      await audit(
        JSON.stringify({
          action:
            action === "void"
              ? "tickets_voided"
              : isTest
                ? "test_marked"
                : "test_unmarked",
          reason,
        }),
        id,
        actor,
      );
      if (action === "void" || isTest)
        await run(
          `UPDATE outbox SET status=CASE WHEN channel='telegram' THEN 'tg_disabled' ELSE 'disabled' END,error='Заказ аннулирован или отмечен как тестовый' WHERE order_id=? AND (${activeDelivery} OR status IN ('waiting_chat','waiting_message'))`,
          id,
        );
      return get("SELECT * FROM orders WHERE id=?", id);
    });
  return {
    db,
    get,
    all,
    run,
    transaction,
    audit,
    event,
    adminEvent,
    setEventChat,
    reserved,
    quote,
    pricingOverview,
    promoUsage,
    updatePricing,
    enqueue,
    pinTelegramChat,
    markPaid,
    checkin,
    attendance,
    orderAttendance,
    searchTickets,
    previewCheckin,
    checkinGroup,
    orderWristbands,
    wristbandSummary,
    previewWristbands,
    issueWristbands,
    manageOrder,
  };
}

export async function seed(store) {
  if (await store.get("SELECT id FROM events LIMIT 1")) return;
  await store.run(
    "INSERT INTO events(id,title,subtitle,date,time,venue,address,price,capacity,description,dresscode,age,published,sales_open,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    "red-moon",
    "Ночь красной луны",
    "Костюмированный бал-вечеринка",
    "2026-10-31",
    "20:00",
    "Гастродвор",
    "наб. имени В.И. Ленина, 15, Ялта",
    500000,
    200,
    "Одна ночь, в которой можно стать кем угодно. Наденьте свой самый загадочный образ и станьте частью истории под красной луной.",
    "Black, red & a little mystery",
    21,
    1,
    1,
    new Date().toISOString(),
  );
  await store.run(
    "INSERT INTO promotion_events(event_id,slug) VALUES (?,?)",
    "red-moon",
    "moon",
  );
}
