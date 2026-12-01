import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { resolve, dirname } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import QRCode from "qrcode";
import { openDatabase } from "./database.mjs";
import { openStore, seed, token, AppError } from "./store.mjs";
import { ensureEventSlug, ensureEventSlugs } from "./event-slugs.mjs";
import {
  providerConfig,
  paymentMode,
  createPayment,
  readStatus,
  checkMerchant,
} from "./qrm.mjs";
import {
  priceTiersSchema,
  orderPriceLines,
  pricingUpdateSchema,
  promoCodeSchema,
  ticketOptionsSchema,
  ticketOption,
  ticketItemsSchema,
  validateTicketSelection,
} from "./pricing.mjs";
import { channelReady, processOutbox } from "./delivery.mjs";
import { displayStatus } from "./telegram-queue.mjs";
import { checkSmsAero } from "./smsaero.mjs";
import {
  isTelegramChatId,
  isTelegramChatReference,
  telegram,
} from "./telegram.mjs";
import { legalService } from "./legal.mjs";
import { marketingService } from "./marketing.mjs";
import { staffService } from "./staff.mjs";
import { paymentSettings } from "./payment-settings.mjs";
import {
  promotionService,
  registerTeamRoutes,
  isPromotionPath,
  createGroupAccess,
} from "./promotion.mjs";

const hash = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) =>
  timingSafeEqual(Buffer.from(hash(String(a))), Buffer.from(hash(String(b))));
const now = () => new Date().toISOString();
const checkinCode = z
  .string()
  .max(500)
  .transform((value) => {
    const code = value.trim();
    return code.includes("/ticket/")
      ? code.split("/ticket/").pop().split(/[?#]/)[0]
      : code;
  })
  .refine((code) => /^[a-f0-9]{48}$/.test(code), "Неверный QR билета");
const checkinInput = z.object({
  event_id: z.string().min(1).max(100),
  code: checkinCode,
});
const checkinResponse = (t) => ({
  accepted: t.accepted,
  name: `${t.first_name} ${t.last_name}`,
  ordinal: t.ordinal,
  used_at: t.used_at,
  method: t.method,
  mode: t.mode,
  ticket_label: t.ticket_label,
  group: t.group,
  ...(t.admitted === undefined
    ? {}
    : { admitted: t.admitted, ordinals: t.ordinals, replayed: t.replayed }),
});
const customerSchema = z.object({
  first_name: z.string().trim().min(2).max(60),
  last_name: z.string().trim().min(2).max(60),
  phone: z
    .string()
    .transform((s) => s.replace(/[^\d+]/g, ""))
    .refine((s) => /^\+?[1-9]\d{9,14}$/.test(s), "Проверьте номер телефона"),
  email: z.email().max(160),
  quantity: z.number().int().min(1).max(10),
  ticket_items: ticketItemsSchema.optional(),
  event_id: z.string().min(1).max(80),
  ticket_option: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/)
    .optional(),
});
const eventChatSchema = z.string().refine(isTelegramChatId).nullable();
const eventSchema = z.object({
  title: z.string().trim().min(3).max(100),
  subtitle: z.string().trim().min(3).max(120),
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  venue: z.string().trim().min(2).max(100),
  address: z.string().trim().min(2).max(200),
  price: z.number().int().min(100).max(100000000),
  price_tiers: priceTiersSchema.nullable().optional(),
  ticket_options: ticketOptionsSchema.optional(),
  capacity: z.number().int().min(1).max(100000),
  description: z.string().trim().max(3000),
  dresscode: z.string().max(200),
  age: z.number().int().min(-1).max(21),
  telegram_chat_id: eventChatSchema.optional(),
  payment_account: z.enum(["default", "livadia"]).optional(),
  layout: z
    .enum(["default", "odisseya", "new-year", "gastrodvor-new-year"])
    .optional(),
  contact_phone: z
    .string()
    .trim()
    .regex(/^(?:|\+?[\d ()-]{10,25})$/)
    .optional(),
  published: z.boolean(),
  sales_open: z.boolean(),
  hero_image: z
    .string()
    .regex(
      /^\/(?:assets\/(?:red-moon\.png|odisseya\.jpg|livadia-new-year\/theatre-hero\.webp|gastrodvor-new-year\/poster\.webp)|media\/[a-f0-9]{48}\.(?:png|jpg|webp))$/,
    )
    .default("/assets/red-moon.png"),
});

export async function createApp({
  dbPath = process.env.DB_PATH || "./data/events.sqlite",
  databaseUrl = process.env.DATABASE_URL,
  demo = process.env.DEMO_MODE === "true",
  origin = process.env.APP_ORIGIN || "http://localhost:5173",
  testing = false,
  runtimeRole = process.env.EVENTS_RUNTIME_ROLE ?? "primary",
  legalDocuments,
  teamGroupAccess = createGroupAccess(
    process.env.TELEGRAM_MINIAPP_GROUP_ID || "",
  ),
  mediaDir = resolve(dirname(dbPath), "media"),
} = {}) {
  if (!["primary", "web", "standby"].includes(runtimeRole))
    throw new Error("EVENTS_RUNTIME_ROLE must be primary, web, or standby");
  const production = process.env.NODE_ENV === "production";
  if (
    production &&
    (demo ||
      !process.env.ADMIN_PASSWORD ||
      process.env.ADMIN_PASSWORD.length < 16 ||
      !process.env.SCANNER_PASSWORD ||
      process.env.SCANNER_PASSWORD.length < 16 ||
      process.env.ADMIN_PASSWORD === process.env.SCANNER_PASSWORD ||
      !origin.startsWith("https://"))
  )
    throw new Error(
      "Production requires HTTPS, distinct strong staff passwords and DEMO_MODE=false",
    );
  if (process.env.REQUIRE_POSTGRES === "true" && !databaseUrl)
    throw new Error("DATABASE_URL is required on ephemeral hosting");
  if (runtimeRole === "standby") {
    const db = await openDatabase(dbPath, databaseUrl);
    const app = express();
    app.disable("x-powered-by");
    app.use((_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    });
    app.get("/api/health", async (_req, res) => {
      try {
        await db.get("SELECT 1");
        res.json({ status: "ok", runtime_role: "standby" });
      } catch {
        res
          .status(503)
          .json({ status: "unavailable", runtime_role: "standby" });
      }
    });
    app.get("/", (_req, res) =>
      res.type("text/plain").send("Резервный экземпляр Events Chaika"),
    );
    app.use((_req, res) => res.status(503).json({ status: "standby" }));
    return { app, close: () => db.close() };
  }
  const primary = runtimeRole === "primary";
  const store = await openStore(dbPath, databaseUrl, demo ? "demo" : "live", {
    initialize: primary,
  });
  const staffAccounts = staffService(store, { demo });
  const payments = paymentSettings(store);
  const marketing = marketingService(store);
  const promotion = promotionService(store, origin);
  let legal;
  try {
    legal = await legalService(store, {
      demo,
      documents: legalDocuments,
      publish: primary,
    });
  } catch (error) {
    await store.db.close();
    throw error;
  }
  if (primary)
    await store.transaction(async () => {
      await seed(store);
      await ensureEventSlugs(store);
    });
  // A rolling deploy may overlap a healthy instance. Recover only expired leases.
  const recover = async () => {
    await store.run(
      "UPDATE orders SET status='unknown',diagnostic='Создание прервано. Проверьте QRM' WHERE status='creating' AND created_at<?",
      new Date(Date.now() - 120000).toISOString(),
    );
    await store.run(
      "UPDATE outbox SET status='retry',error='Обновление сообщения прервано; повторяем редактирование' WHERE status='sending' AND channel='telegram' AND provider_id IS NOT NULL AND attempts<9 AND next_at<?",
      Date.now(),
    );
    await store.run(
      "UPDATE outbox SET status='unknown',error='Отправка прервана. Проверьте сервис' WHERE status='sending' AND next_at<?",
      Date.now(),
    );
  };
  if (primary) await recover();
  const app = express();
  app.disable("x-powered-by");
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 3)
    throw new Error("TRUST_PROXY_HOPS must be 0..3");
  if (proxyHops) app.set("trust proxy", proxyHops);
  // A short source link renders the same public poster as the homepage.
  // Its document policy survives the client-side canonical URL replacement.
  const analyticsSource = (req) =>
    req.path === "/" || req.path.startsWith("/e/") || isPromotionPath(req.path)
      ? "https://mc.yandex.ru"
      : "";
  app.use(
    helmet({
      contentSecurityPolicy: production
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", analyticsSource],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", "data:", "blob:", analyticsSource],
              connectSrc: ["'self'", analyticsSource],
              fontSrc: ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: [
                (req) =>
                  req.path === "/team"
                    ? "https://web.telegram.org https://*.web.telegram.org"
                    : "'none'",
              ],
              baseUri: ["'self'"],
            },
          }
        : false,
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  const normalJson = express.json({ limit: "24kb" });
  app.use((req, res, next) => {
    if (req.path === "/team") {
      res.removeHeader("X-Frame-Options");
      res.set("Cache-Control", "no-store");
    }
    next();
  });
  app.use((req, res, next) =>
    req.path === "/api/admin/media" ? next() : normalJson(req, res, next),
  );
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    "/api",
    rateLimit({
      windowMs: 60000,
      limit: 160,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Слишком много запросов. Подождите минуту." },
    }),
  );
  const authLimit = rateLimit({
    windowMs: 15 * 60000,
    limit: 15,
    skipSuccessfulRequests: true,
    message: { error: "Слишком много попыток входа. Подождите 15 минут." },
  });
  const teamAuthLimit = rateLimit({
    windowMs: 15 * 60000,
    limit: 15,
    skipSuccessfulRequests: true,
    message: { error: "Слишком много попыток входа. Подождите 15 минут." },
  });
  const staffWriteLimit = rateLimit({
    windowMs: 60000,
    limit: 10,
    message: {
      error: "Слишком много изменений сотрудников. Подождите минуту.",
    },
  });
  const orderLimit = rateLimit({
    windowMs: 60000,
    limit: 8,
    message: { error: "Подождите минуту перед новым заказом." },
  });
  const cookies = (req) =>
    Object.fromEntries(
      (req.headers.cookie || "")
        .split(";")
        .map((v) => v.trim().split("="))
        .filter((v) => v.length === 2),
    );
  const setCookie = (res, name, value, maxAge) =>
    res.cookie(name, value, {
      httpOnly: true,
      secure: production,
      sameSite: "strict",
      maxAge,
      path: "/",
    });
  app.use("/api", async (req, res, next) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
      !req.path.startsWith("/webhooks/")
    ) {
      const allowed = [
        origin,
        ...(!production
          ? ["http://127.0.0.1:5173", "http://localhost:5173"]
          : []),
      ];
      if (!allowed.includes(req.headers.origin))
        return next(new AppError(403, "Недопустимый источник запроса"));
    }
    const session = cookies(req).staff;
    req.staff = session ? await staffAccounts.session(hash(session)) : null;
    next();
  });
  const staff = (req, _res, next) =>
    req.staff ? next() : next(new AppError(401, "Войдите в систему"));
  const admin = (req, _res, next) =>
    req.staff?.role === "admin"
      ? next()
      : next(new AppError(403, "Нужен доступ администратора"));
  const mode = (account = "default") => (demo ? "demo" : paymentMode(account));
  app.get("/api/health", async (_req, res) => {
    await store.get("SELECT 1 AS ready");
    res.json({ ok: true });
  });
  const availability = (account = "default") => {
    if (demo) return true;
    try {
      const config = providerConfig(mode(account), account);
      if (mode(account) === "live" && !config.merchantId) return false;
      return origin.startsWith("https://");
    } catch {
      return false;
    }
  };
  app.get("/api/config", async (req, res) => {
    const event = req.query.event
      ? await store.event(z.string().max(80).parse(req.query.event))
      : null;
    if (
      req.query.event &&
      (!event || (!event.published && req.staff?.role !== "admin"))
    )
      throw new AppError(404, "Мероприятие не найдено");
    const account = await payments.resolve(event?.payment_account || "default");
    if (!/^[a-f0-9]{48}$/.test(cookies(req).buyer || ""))
      setCookie(res, "buyer", token(), 30 * 86400000);
    res.json({
      demo,
      paymentMode: mode(account),
      paymentReady: availability(account),
    });
  });
  app.get("/api/promotion/resolve", async (req, res) =>
    res.json(await promotion.resolve(req.query.event, req.query.source)),
  );
  registerTeamRoutes(app, {
    store,
    promotion,
    authLimit: teamAuthLimit,
    groupAccess: teamGroupAccess,
  });
  app.get("/api/events", async (_req, res) =>
    res.json(
      await Promise.all(
        (
          await store.all(
            "SELECT id FROM events WHERE published=1 ORDER BY date,time",
          )
        ).map((e) => store.event(e.id)),
      ),
    ),
  );
  app.get("/api/events/:id/quote", async (req, res) => {
    const promoCode = req.query.promo_code
      ? promoCodeSchema.parse(req.query.promo_code)
      : "";
    const quantity = z.coerce
      .number()
      .int()
      .min(1)
      .max(10)
      .parse(req.query.quantity);
    const optionId = z
      .string()
      .max(40)
      .parse(req.query.ticket_option || "");
    let items;
    try {
      if (req.query.ticket_items !== undefined)
        items = ticketItemsSchema.parse(
          JSON.parse(z.string().max(2000).parse(req.query.ticket_items)),
        );
      validateTicketSelection(quantity, optionId, items);
    } catch {
      throw new AppError(
        400,
        "Проверьте категории и количество билетов",
        "TICKET_OPTION_INVALID",
      );
    }
    const quote = await store.transaction(async () => {
      const e = await store.event(req.params.id);
      if (
        !e ||
        (!req.staff &&
          (!e.published ||
            !e.sales_open ||
            new Date(`${e.date}T${e.time}:00+03:00`) <= new Date()))
      )
        throw new AppError(409, "Продажа билетов закрыта");
      if (e.available < quantity)
        throw new AppError(409, "Недостаточно свободных билетов");
      return store.quote(e.id, quantity, promoCode, optionId, items);
    });
    res.json(quote);
  });
  app.get("/api/legal", (req, res) =>
    res.json(legal.summary(req.query.event_id)),
  );
  app.get("/api/marketing/:token", async (req, res) => {
    res.json(await marketing.status(req.params.token));
  });
  app.post("/api/marketing/:token/unsubscribe", async (req, res) => {
    res.json(await marketing.withdraw(req.params.token));
  });
  app.get("/api/legal/:slug", async (req, res) => {
    if (req.query.hash !== undefined && typeof req.query.hash !== "string")
      throw new AppError(400, "Неверная версия документа");
    res.json(await legal.document(req.params.slug, req.query.hash));
  });
  app.get("/api/auth", async (_req, res) =>
    res.json({
      ...staffAccounts.publicSession(_req.staff),
      demo,
      legacy_door_login: !(await staffAccounts.hasDoorAccounts()),
    }),
  );
  app.post("/api/auth/login", authLimit, async (req, res) => {
    const { value, user } = await staffAccounts.login(req.body);
    if (req.staff)
      await store.run("DELETE FROM sessions WHERE id=?", req.staff.id);
    setCookie(res, "staff", value, 12 * 3600000);
    res.json(user);
  });
  app.post("/api/auth/logout", async (req, res) => {
    if (req.staff)
      await store.run("DELETE FROM sessions WHERE id=?", req.staff.id);
    res.clearCookie("staff", { path: "/" });
    res.json({ ok: true });
  });
  app.get("/api/admin/staff", staff, admin, async (_req, res) =>
    res.json(await staffAccounts.list()),
  );
  app.post(
    "/api/admin/staff",
    staff,
    admin,
    staffWriteLimit,
    async (req, res) =>
      res.status(201).json(await staffAccounts.create(req.body, req.staff)),
  );
  app.patch(
    "/api/admin/staff/:id",
    staff,
    admin,
    staffWriteLimit,
    async (req, res) =>
      res.json(await staffAccounts.update(req.params.id, req.body, req.staff)),
  );

  const publicOrder = async (o) => {
    const e = await store.event(o.event_id);
    const tickets = await store.all(
      "SELECT code,ordinal,used_at FROM tickets WHERE order_id=? ORDER BY ordinal",
      o.id,
    );
    return {
      id: o.id,
      access_token: o.access_token,
      event: e,
      first_name: o.first_name,
      last_name: o.last_name,
      quantity: o.quantity,
      unit_price: o.unit_price,
      ticket_option: o.ticket_option,
      ticket_label: o.ticket_label,
      price_breakdown: orderPriceLines(o),
      discount: o.discount_snapshot ? JSON.parse(o.discount_snapshot) : null,
      total: o.total,
      status: o.status,
      voided_at: o.voided_at,
      is_test: Boolean(o.is_test),
      method: o.method,
      mode: o.mode,
      created_at: o.created_at,
      expires_at: o.expires_at,
      payment_url: o.payment_url,
      qr_image: o.qr_url
        ? await QRCode.toDataURL(o.qr_url, { width: 320, margin: 3 })
        : null,
      tickets: await Promise.all(
        (o.voided_at || o.is_test ? [] : tickets).map(async (t) => ({
          ...t,
          qr_image: await QRCode.toDataURL(`${origin}/ticket/${t.code}`, {
            width: 320,
            margin: 3,
          }),
        })),
      ),
      delivery: await store.all(
        `SELECT channel,CASE WHEN status IN ('waiting_chat','waiting_message') THEN 'pending' ELSE ${displayStatus} END AS status FROM outbox WHERE order_id=? AND kind='tickets'`,
        o.id,
      ),
      unsubscribe_url: await marketing.linkForOrder(o.id),
    };
  };
  app.post("/api/orders", orderLimit, async (req, res) => {
    const input = customerSchema.parse(req.body);
    try {
      validateTicketSelection(
        input.quantity,
        input.ticket_option,
        input.ticket_items,
      );
    } catch {
      throw new AppError(
        400,
        "Проверьте категории и количество билетов",
        "TICKET_OPTION_INVALID",
      );
    }
    const promoCode = req.body.promo_code
      ? promoCodeSchema.parse(req.body.promo_code)
      : "";
    const buyer = cookies(req).buyer;
    if (!buyer || !/^[a-f0-9]{48}$/.test(buyer))
      throw new AppError(400, "Обновите страницу перед покупкой");
    const key = z.uuid().parse(req.headers["idempotency-key"]);
    const expectedTotal = z
      .number()
      .int()
      .nonnegative()
      .optional()
      .parse(req.body.expected_total);
    const acceptanceInput = Object.fromEntries(
      ["terms", "consent"].map((kind) => [
        kind,
        {
          accepted: req.body.acceptances?.[kind]?.accepted === true,
          hash:
            typeof req.body.acceptances?.[kind]?.hash === "string"
              ? req.body.acceptances[kind].hash
              : null,
        },
      ]),
    );
    // Omitted/unchecked marketing never opts in and preserves old retry hashes.
    if (req.body.acceptances?.marketing?.accepted === true)
      acceptanceInput.marketing = {
        accepted: true,
        hash:
          typeof req.body.acceptances.marketing.hash === "string"
            ? req.body.acceptances.marketing.hash
            : null,
      };
    const requestHash = hash(
      JSON.stringify({
        input,
        ...(promoCode ? { promo_code: promoCode } : {}),
        ...(expectedTotal === undefined
          ? {}
          : { expected_total: expectedTotal }),
        acceptances: acceptanceInput,
        ...(req.body.attribution ? { attribution: req.body.attribution } : {}),
      }),
    );
    let fresh = false;
    const o = await store.transaction(async () => {
      const existing = await store.get(
        "SELECT * FROM orders WHERE buyer_session=? AND idempotency=?",
        hash(buyer),
        key,
      );
      if (existing) {
        if (existing.request_hash !== requestHash)
          throw new AppError(
            409,
            "Этот запрос уже использован для другого заказа",
          );
        return existing;
      }
      legal.validate(acceptanceInput);
      legal.validateMarketing(acceptanceInput.marketing, input.event_id);
      const e = await store.event(input.event_id);
      if (
        !e ||
        !e.published ||
        !e.sales_open ||
        new Date(`${e.date}T${e.time}:00+03:00`) <= new Date()
      )
        throw new AppError(409, "Продажа билетов закрыта");
      if (e.available < input.quantity)
        throw new AppError(409, "Недостаточно свободных билетов");
      const paymentAccount = await payments.resolve(e.payment_account);
      if (!availability(paymentAccount))
        throw new AppError(
          503,
          "Оплата пока не подключена. Пожалуйста, вернитесь позже.",
        );
      const price = await store.quote(
        e.id,
        input.quantity,
        promoCode,
        input.ticket_option,
        input.ticket_items,
      );
      if (
        ((e.price_tiers ||
          e.has_price_schedule ||
          e.ticket_options.length ||
          promoCode) &&
          expectedTotal === undefined) ||
        (expectedTotal !== undefined && expectedTotal !== price.total)
      )
        throw new AppError(
          409,
          "Стоимость изменилась. Проверьте обновлённую сумму и подтвердите оплату ещё раз.",
          "PRICE_CHANGED",
        );
      const id = randomUUID();
      const { ticket_items: _selection, ...customer } = input;
      const values = {
        id,
        access_token: token(),
        ...customer,
        ticket_option: price.ticket_option,
        ticket_label: price.ticket_label,
        unit_price: price.lines[0].unit_price,
        total: price.total,
        price_breakdown:
          e.price_tiers ||
          e.has_price_schedule ||
          e.ticket_options.length ||
          promoCode
            ? JSON.stringify(price.lines)
            : null,
        discount_snapshot: price.promo
          ? JSON.stringify({
              ...price.promo,
              subtotal: price.subtotal,
              discount_total: price.discount_total,
            })
          : null,
        status: demo ? "pending" : "creating",
        method: "sbp",
        mode: mode(paymentAccount),
        payment_account: e.payment_account,
        created_at: now(),
        expires_at: new Date(Date.now() + 15 * 60000).toISOString(),
        buyer_session: hash(buyer),
        idempotency: key,
        request_hash: requestHash,
        webhook_token: token(),
        ...(await promotion.attribution(req.body.attribution, input.event_id)),
      };
      const keys = Object.keys(values);
      await store.run(
        `INSERT INTO orders (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`,
        ...Object.values(values),
      );
      await legal.record(values, acceptanceInput);
      await store.enqueue(id, "created");
      fresh = true;
      return await store.get("SELECT * FROM orders WHERE id=?", id);
    });
    if (fresh && !demo) {
      try {
        const payment = await createPayment(
          o,
          await store.event(o.event_id),
          origin,
          await payments.resolve(o.payment_account),
        );
        await store.run(
          "UPDATE orders SET status='pending',operation_id=?,payment_url=?,qr_url=?,merchant_id=? WHERE id=? AND status='creating'",
          payment.operationId,
          payment.paymentUrl,
          payment.qrUrl,
          payment.merchantId,
          o.id,
        );
      } catch (e) {
        await store.run(
          "UPDATE orders SET status=?,diagnostic=? WHERE id=? AND status='creating'",
          e.outcome === "failed" ? "failed" : "unknown",
          e.outcome ? e.message : "Ответ QRM не прошёл проверку",
          o.id,
        );
      }
    }
    res
      .status(fresh ? 201 : 200)
      .json(
        await publicOrder(
          await store.get("SELECT * FROM orders WHERE id=?", o.id),
        ),
      );
  });
  app.get("/api/orders/:token", async (req, res) => {
    const o = await store.get(
      "SELECT * FROM orders WHERE access_token=?",
      req.params.token,
    );
    if (!o) throw new AppError(404, "Заказ не найден");
    res.json(await publicOrder(o));
  });
  app.post("/api/orders/:token/demo-pay", async (req, res) => {
    if (!demo) throw new AppError(404, "Не найдено");
    const o = await store.get(
      "SELECT * FROM orders WHERE access_token=? AND mode='demo'",
      req.params.token,
    );
    if (!o) throw new AppError(404, "Заказ не найден");
    if (!["pending", "paid"].includes(o.status))
      throw new AppError(409, "Заказ закрыт");
    await store.markPaid(o.id);
    res.json({ ok: true });
  });
  app.get("/api/tickets/:code", async (req, res) => {
    const t = await store.get(
      `SELECT t.code,t.ordinal,t.used_at,t.order_id,o.first_name,o.last_name,o.status,o.mode,o.method,o.event_id,o.voided_at,o.is_test,o.ticket_label FROM tickets t JOIN orders o ON o.id=t.order_id WHERE code=?`,
      req.params.code,
    );
    if (!t) throw new AppError(404, "Билет не найден");
    if (t.voided_at)
      throw new AppError(
        410,
        "Билет аннулирован. По вопросам заказа: event@chaika.team",
      );
    if (t.is_test)
      throw new AppError(
        409,
        "Этот билет отмечен как тестовый и не даёт права прохода",
      );
    const { order_id, ...ticket } = t;
    res.json({
      ...ticket,
      group: await store.orderAttendance(order_id),
      unsubscribe_url: await marketing.linkForOrder(order_id),
      event: await store.event(t.event_id),
      qr_image: await QRCode.toDataURL(`${origin}/ticket/${t.code}`, {
        width: 320,
        margin: 3,
      }),
    });
  });
  const checking = new Set();
  const reconcile = async (id) => {
    if (checking.has(id)) return;
    const o = await store.get("SELECT * FROM orders WHERE id=?", id);
    if (
      !o ||
      !o.operation_id ||
      !["sandbox", "live"].includes(o.mode) ||
      ["paid", "paid_review"].includes(o.status)
    )
      return;
    checking.add(id);
    try {
      const status = await readStatus(
        o.operation_id,
        o.mode,
        await payments.resolve(o.payment_account),
      );
      if (status.operation_sum !== o.total) throw new Error("amount_mismatch");
      if (status.operation_status_code === 5) await store.markPaid(id);
      else if ([6, 8].includes(status.operation_status_code))
        await store.run(
          "UPDATE orders SET status=? WHERE id=? AND status NOT IN ('paid','paid_review')",
          status.operation_status_code === 6 ? "cancelled" : "expired",
          id,
        );
      else if (![0, 3, 4].includes(status.operation_status_code))
        throw new Error("unknown_status");
      await store.run(
        "UPDATE orders SET checked_at=?,check_attempts=check_attempts+1,diagnostic=CASE WHEN status='paid_review' THEN diagnostic ELSE NULL END WHERE id=?",
        now(),
        id,
      );
    } catch (e) {
      await store.run(
        "UPDATE orders SET checked_at=?,check_attempts=check_attempts+1,diagnostic=? WHERE id=?",
        now(),
        e.message === "amount_mismatch"
          ? "Сумма QRM не совпала с заказом"
          : "Не удалось подтвердить статус QRM",
        id,
      );
    } finally {
      checking.delete(id);
    }
  };
  app.post("/api/webhooks/qrm/:id/:secret", async (req, res) => {
    const o = await store.get("SELECT * FROM orders WHERE id=?", req.params.id);
    if (!o || !same(o.webhook_token, req.params.secret))
      throw new AppError(403, "Недопустимый callback");
    // Callback body is untrusted. The secret correlates a saved order; only GET verifies payment.
    await reconcile(o.id);
    res.json({ ok: true });
  });
  app.get("/api/admin/overview", staff, async (req, res) => {
    const readEvent =
      req.staff.role === "admin" ? store.adminEvent : store.event;
    const events = await Promise.all(
      (await store.all("SELECT id FROM events ORDER BY date")).map((e) =>
        readEvent(e.id),
      ),
    );
    if (req.staff.role === "door") return res.json({ events });
    const orders = await store.all(
      "SELECT o.id,o.event_id,o.first_name,o.last_name,o.phone,o.email,o.quantity,o.ticket_label,o.total,o.status,o.method,o.mode,o.is_test,o.voided_at,o.void_reason,o.created_at,o.paid_at,o.checked_at,o.diagnostic,o.access_token,o.source_label,o.source_path,e.title,(SELECT COUNT(*) FROM tickets t WHERE t.order_id=o.id AND t.used_at IS NOT NULL) AS checked_count FROM orders o JOIN events e ON e.id=o.event_id ORDER BY o.created_at DESC LIMIT 500",
    );
    const attendance = await store.get(
      "SELECT COUNT(*) AS sold,COALESCE(SUM(CASE WHEN t.used_at IS NOT NULL THEN 1 ELSE 0 END),0) AS checked FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.status='paid' AND o.is_test=0 AND (o.voided_at IS NULL OR t.used_at IS NOT NULL) AND (?=1 OR o.mode='live')",
      demo ? 1 : 0,
    );
    res.json({
      events,
      orders,
      stats: {
        sold: attendance.sold,
        checked: attendance.checked,
        revenue: (
          await store.get(
            "SELECT COALESCE(SUM(total),0) n FROM orders WHERE status='paid' AND method!='invite' AND (?=1 OR mode='live')",
            demo ? 1 : 0,
          )
        ).n,
      },
      integrations: {
        qrm: availability() && !demo,
        mode: mode(),
        telegram:
          channelReady("telegram") &&
          (isTelegramChatReference(process.env.TELEGRAM_CHAT_ID) ||
            events.some((event) => event.telegram_chat_id)),
        email: channelReady("email"),
        sms: channelReady("sms"),
      },
      deliveries: await store.all(
        `SELECT id,order_id,channel,kind,${displayStatus} AS status,attempts,sent_at,error,provider_id,provider_status FROM outbox ORDER BY rowid DESC LIMIT 100`,
      ),
    });
  });
  app.get(
    "/api/admin/orders/:id/acceptances",
    staff,
    admin,
    async (req, res) => {
      if (!(await store.get("SELECT id FROM orders WHERE id=?", req.params.id)))
        throw new AppError(404, "Заказ не найден");
      res.json(
        await store.all(
          "SELECT a.kind,a.accepted_at,d.slug,d.version,d.hash,d.title,d.acceptance_label,NULL AS withdrawn_at FROM order_acceptances a JOIN legal_documents d ON d.hash=a.document_hash WHERE a.order_id=? UNION ALL SELECT 'marketing' AS kind,a.accepted_at,d.slug,d.version,d.hash,d.title,d.acceptance_label,a.withdrawn_at FROM sms_consents a JOIN legal_documents d ON d.hash=a.document_hash WHERE a.order_id=? ORDER BY kind",
          req.params.id,
          req.params.id,
        ),
      );
    },
  );
  app.post(
    "/api/admin/media",
    staff,
    admin,
    express.json({ limit: "6mb" }),
    async (req, res) => {
      const value = z.string().max(5600000).parse(req.body.data);
      const match =
        /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
      if (!match) throw new AppError(400, "Поддерживаются PNG, JPEG и WebP");
      const buffer = Buffer.from(match[2], "base64");
      if (buffer.length > 4 * 1024 * 1024)
        throw new AppError(413, "Изображение должно быть меньше 4 МБ");
      const valid =
        match[1] === "png"
          ? buffer
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : match[1] === "jpeg"
            ? buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
            : buffer.subarray(0, 4).toString() === "RIFF" &&
              buffer.subarray(8, 12).toString() === "WEBP";
      if (!valid)
        throw new AppError(400, "Файл не соответствует формату изображения");
      const filename = token() + "." + (match[1] === "jpeg" ? "jpg" : match[1]);
      if (store.db.kind === "postgres") {
        await store.run(
          "INSERT INTO media(filename,mime,content,created_at) VALUES (?,?,?,?)",
          filename,
          `image/${match[1]}`,
          buffer,
          now(),
        );
      } else {
        await mkdir(mediaDir, { recursive: true });
        await writeFile(resolve(mediaDir, filename), buffer, {
          flag: "wx",
          mode: 0o644,
        });
      }
      await store.audit("image_upload", filename, req.staff.role);
      res.status(201).json({ url: "/media/" + filename });
    },
  );
  app.get("/api/admin/events/:id/pricing", staff, admin, async (req, res) => {
    res.json(await store.pricingOverview(req.params.id));
  });
  app.put("/api/admin/events/:id/pricing", staff, admin, async (req, res) => {
    const input = pricingUpdateSchema.parse(req.body);
    res.json(await store.updatePricing(req.params.id, input, req.staff.role));
  });
  app.post("/api/admin/events", staff, admin, async (req, res) => {
    const { telegram_chat_id, ...data } = eventSchema.parse(req.body);
    const id = randomUUID();
    const values = {
      id,
      ...data,
      price_tiers: data.price_tiers ? JSON.stringify(data.price_tiers) : null,
      ticket_options: JSON.stringify(data.ticket_options || []),
      published: Number(data.published),
      sales_open: Number(data.sales_open),
      created_at: now(),
    };
    const keys = Object.keys(values);
    const created = await store.transaction(async () => {
      await store.run(
        `INSERT INTO events (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`,
        ...Object.values(values),
      );
      await ensureEventSlug(store, id, data.title);
      await store.setEventChat(id, telegram_chat_id);
      await store.audit("event_create", id, req.staff.role);
      return store.adminEvent(id);
    });
    res.status(201).json(created);
  });
  const updateEvent = async (req, res) => {
    const partial = req.method === "PATCH";
    const parsed = partial
      ? eventSchema.partial().strict().parse(req.body)
      : eventSchema.parse(req.body);
    // Zod fills some defaults even for a partial object. Only client-supplied keys may be written by PATCH.
    const { telegram_chat_id, ...data } = partial
      ? Object.fromEntries(
          Object.keys(req.body).map((key) => [key, parsed[key]]),
        )
      : parsed;
    if (partial && !Object.keys(req.body).length)
      throw new AppError(400, "Укажите изменённые поля");
    const updated = await store.transaction(async () => {
      const e = await store.event(req.params.id);
      if (!e) throw new AppError(404, "Мероприятие не найдено");
      if (
        e.price_tiers &&
        ((data.capacity !== undefined && data.capacity !== e.capacity) ||
          (data.price !== undefined && data.price !== e.base_price) ||
          (data.price_tiers !== undefined &&
            JSON.stringify(data.price_tiers) !== JSON.stringify(e.price_tiers)))
      )
        throw new AppError(
          409,
          "Меняйте количество и стоимость в разделе «Билеты и цены». Если настройки уже изменены, откройте событие заново.",
        );
      if (
        data.capacity !== undefined &&
        data.capacity < (await store.reserved(e.id))
      )
        throw new AppError(
          409,
          "Лимит меньше количества проданных и зарезервированных билетов",
        );
      if (
        data.price_tiers !== undefined &&
        JSON.stringify(data.price_tiers) !== JSON.stringify(e.price_tiers) &&
        (await store.get(
          "SELECT id FROM orders WHERE event_id=? AND price_breakdown IS NOT NULL LIMIT 1",
          e.id,
        ))
      )
        throw new AppError(
          409,
          "Ценовые ступени уже используются заказами. Нельзя изменять их границы или цены.",
        );
      const values = {
        ...data,
        ...(data.ticket_options === undefined
          ? {}
          : { ticket_options: JSON.stringify(data.ticket_options) }),
        ...(data.price_tiers === undefined
          ? {}
          : {
              price_tiers: data.price_tiers
                ? JSON.stringify(data.price_tiers)
                : null,
            }),
        ...(data.published === undefined
          ? {}
          : { published: Number(data.published) }),
        ...(data.sales_open === undefined
          ? {}
          : { sales_open: Number(data.sales_open) }),
      };
      if (Object.keys(values).length)
        await store.run(
          `UPDATE events SET ${Object.keys(values)
            .map((k) => `${k}=?`)
            .join(",")} WHERE id=?`,
          ...Object.values(values),
          e.id,
        );
      await store.setEventChat(e.id, telegram_chat_id);
      await store.audit("event_update", e.id, req.staff.role);
      return store.adminEvent(e.id);
    });
    res.json(updated);
  };
  app.put("/api/admin/events/:id", staff, admin, updateEvent);
  app.patch("/api/admin/events/:id", staff, admin, updateEvent);
  app.post("/api/admin/issue", staff, admin, async (req, res) => {
    const input = customerSchema.parse(req.body);
    if (input.ticket_items)
      throw new AppError(
        400,
        "Для ручной выдачи выберите одну категорию билетов",
      );
    const method = z.enum(["invite", "cash"]).parse(req.body.method);
    if (method === "cash" && req.body.cash_received !== true)
      throw new AppError(400, "Подтвердите получение наличных");
    const idempotency = z.uuid().parse(req.headers["idempotency-key"]);
    const expectedTotal = z
      .number()
      .int()
      .nonnegative()
      .optional()
      .parse(req.body.expected_total);
    const id = await store.transaction(async () => {
      const previous = await store.get(
        "SELECT id,request_hash FROM orders WHERE buyer_session=? AND idempotency=?",
        "staff:" + req.staff.id,
        idempotency,
      );
      const requestHash = hash(
        JSON.stringify({
          ...input,
          method,
          ...(expectedTotal === undefined
            ? {}
            : { expected_total: expectedTotal }),
        }),
      );
      if (previous) {
        if (previous.request_hash !== requestHash)
          throw new AppError(409, "Запрос уже использован");
        return previous.id;
      }
      const e = await store.event(input.event_id);
      if (!e) throw new AppError(404, "Мероприятие не найдено");
      if (e.available < input.quantity)
        throw new AppError(409, "Недостаточно мест");
      let option;
      try {
        option = ticketOption(e, input.ticket_option);
      } catch (error) {
        throw new AppError(400, error.message);
      }
      const price =
        method === "invite"
          ? {
              total: 0,
              lines: [{ quantity: input.quantity, unit_price: 0, total: 0 }],
            }
          : await store.quote(e.id, input.quantity, "", input.ticket_option);
      if (
        method === "cash" &&
        (((e.price_tiers || e.has_price_schedule || e.ticket_options.length) &&
          expectedTotal === undefined) ||
          (expectedTotal !== undefined && expectedTotal !== price.total))
      )
        throw new AppError(
          409,
          "Стоимость изменилась. Проверьте обновлённую сумму.",
          "PRICE_CHANGED",
        );
      const id = randomUUID();
      const values = {
        id,
        access_token: token(),
        ...input,
        ticket_option: option?.id || "",
        ticket_label: option?.label || "",
        unit_price: price.lines[0].unit_price,
        total: price.total,
        price_breakdown:
          method !== "invite" &&
          (e.price_tiers || e.has_price_schedule || e.ticket_options.length)
            ? JSON.stringify(price.lines)
            : null,
        status: "pending",
        method,
        mode: demo ? "demo" : "live",
        created_at: now(),
        expires_at: now(),
        buyer_session: "staff:" + req.staff.id,
        idempotency,
        request_hash: requestHash,
        webhook_token: token(),
      };
      await store.run(
        `INSERT INTO orders (${Object.keys(values).join(",")}) VALUES (${Object.keys(
          values,
        )
          .map(() => "?")
          .join(",")})`,
        ...Object.values(values),
      );
      return id;
    });
    await store.markPaid(id);
    await store.audit("issue_" + method, id, req.staff.role);
    res.status(201).json({
      url: `/order/${(await store.get("SELECT access_token FROM orders WHERE id=?", id)).access_token}`,
    });
  });
  app.post("/api/admin/orders/:id/recheck", staff, admin, async (req, res) => {
    await reconcile(req.params.id);
    res.json({ ok: true });
  });
  app.post("/api/admin/orders/:id/manage", staff, admin, async (req, res) => {
    const action = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("void"),
          reason: z.string().trim().min(3).max(500),
          confirmed: z.literal(true),
        }),
        z.object({
          action: z.literal("test"),
          reason: z.string().trim().min(3).max(500),
          isTest: z.boolean(),
        }),
      ])
      .parse(req.body);
    const order = await store.manageOrder(
      req.params.id,
      action,
      `admin:${req.staff.id}`,
    );
    res.json({
      id: order.id,
      is_test: Boolean(order.is_test),
      voided_at: order.voided_at,
    });
  });
  app.post("/api/admin/qrm/check", staff, admin, async (req, res) => {
    const account = z
      .enum(["default", "livadia"])
      .parse(req.body?.account || "default");
    const resolved = await payments.resolve(account);
    const m = await checkMerchant(mode(resolved), resolved);
    res.json({
      firm_name: m.firm_name,
      ready: true,
      requires_receipt: m.requires_receipt,
    });
  });
  app.get("/api/admin/qrm/livadia", staff, admin, async (_req, res) => {
    res.json(await payments.status());
  });
  app.put(
    "/api/admin/qrm/livadia",
    staff,
    admin,
    rateLimit({
      windowMs: 60000,
      limit: 6,
      message: {
        error: "Подождите минуту перед следующей проверкой терминала",
      },
    }),
    async (req, res) => {
      res.json(await payments.save(req.body, `admin:${req.staff.id}`));
    },
  );
  app.post("/api/admin/smsaero/check", staff, admin, async (_req, res) => {
    res.json(await checkSmsAero());
  });
  app.post("/api/admin/telegram/check", staff, admin, async (_req, res) => {
    res.json(await telegram.check());
  });
  app.post(
    "/api/admin/deliveries/:id/retry",
    staff,
    admin,
    async (req, res) => {
      const j = await store.get(
        "SELECT * FROM outbox WHERE id=?",
        req.params.id,
      );
      if (!j) throw new AppError(404, "Отправка не найдена");
      if (
        req.body?.confirmed_message_id !== undefined ||
        req.body?.confirmed_chat_id !== undefined
      ) {
        const proof = z
          .object({
            confirmed_chat_id: z.string().refine(isTelegramChatId),
            confirmed_message_id: z
              .string()
              .regex(/^[1-9]\d{0,15}$/)
              .refine((v) => Number.isSafeInteger(Number(v))),
            source_delivery_id: z.string().min(1).max(100).optional(),
          })
          .strict()
          .parse(req.body);
        await store.transaction(async () => {
          const held = await store.get(
            `SELECT d.chat_id FROM outbox h JOIN order_telegram_destinations d ON d.order_id=h.order_id WHERE h.id=? AND h.channel='telegram' AND h.status='waiting_message'`,
            j.id,
          );
          if (!held || held.chat_id !== proof.confirmed_chat_id)
            throw new AppError(
              409,
              "Исходный чат или состояние отправки не совпадает",
            );
          const conflict = await store.get(
            `SELECT p.id FROM outbox p JOIN order_telegram_destinations d ON d.order_id=p.order_id WHERE p.channel='telegram' AND d.chat_id=? AND p.provider_id IS NOT NULL AND ((p.order_id<>? AND p.provider_id=?) OR (p.order_id=? AND p.provider_id<>?)) LIMIT 1`,
            held.chat_id,
            j.order_id,
            proof.confirmed_message_id,
            j.order_id,
            proof.confirmed_message_id,
          );
          if (conflict)
            throw new AppError(
              409,
              "Номер сообщения расходится с историей заказов",
            );
          const sources = await store.all(
            `SELECT id FROM outbox WHERE channel='telegram' AND order_id=? AND status IN ('sent','unknown') AND provider_id IS NULL ${proof.source_delivery_id ? "AND id=?" : ""} ORDER BY rowid LIMIT 2`,
            j.order_id,
            ...(proof.source_delivery_id ? [proof.source_delivery_id] : []),
          );
          if (!sources.length)
            throw new AppError(409, "Состояние исходной отправки изменилось");
          if (sources.length > 1)
            throw new AppError(
              409,
              "У заказа несколько прежних отправок. Укажите ID проверенной записи",
            );
          await store.run(
            "UPDATE outbox SET provider_id=?,status='sent',error=NULL WHERE id=?",
            proof.confirmed_message_id,
            sources[0].id,
          );
          await store.run(
            "UPDATE outbox SET status='tg_retry',next_at=0,error=NULL WHERE order_id=? AND status='waiting_message'",
            j.order_id,
          );
          await store.audit("telegram_message_verified", j.id, req.staff.actor);
        });
        return res.json({ ok: true });
      }
      if (j.status === "waiting_chat" || j.status === "waiting_message")
        throw new AppError(
          409,
          j.error || "Сначала проверьте исходную отправку в Telegram",
        );
      if (["sent", "sending", "submitted", "delivered"].includes(j.status))
        throw new AppError(409, "Сообщение уже отправлено или отправляется");
      if (j.channel === "sms" && j.provider_id && j.status === "unknown") {
        // An accepted SMS is only rechecked, never resent because status lookup failed.
        await store.run(
          "UPDATE outbox SET status='submitted',status_attempts=0,next_at=0 WHERE id=? AND status='unknown'",
          j.id,
        );
        await store.audit("delivery_recheck", j.id, req.staff.role);
        return res.json({ ok: true });
      }
      if (j.status === "unknown" && req.body.confirm !== true)
        throw new AppError(
          409,
          "Сначала проверьте отправку в сервисе и подтвердите повтор",
        );
      await store.run(
        "UPDATE outbox SET status='pending',next_at=0,provider_id=CASE WHEN channel='telegram' THEN provider_id ELSE NULL END,provider_status=NULL,status_attempts=0 WHERE id=? AND status=?",
        j.id,
        j.status,
      );
      await store.audit("delivery_retry", j.id, req.staff.role);
      res.json({ ok: true });
    },
  );
  app.post("/api/checkin/search", staff, async (req, res) => {
    const { event_id, query } = z
      .object({
        event_id: z.string().min(1).max(100),
        query: z.string().trim().min(1).max(120),
      })
      .parse(req.body);
    if (!(await store.event(event_id)))
      throw new AppError(404, "Мероприятие не найдено");
    res.json(await store.searchTickets(event_id, query, demo));
  });
  app.post("/api/wristbands/search", staff, async (req, res) => {
    const { event_id, query } = z
      .object({
        event_id: z.string().min(1).max(100),
        query: z.string().trim().min(1).max(120),
      })
      .parse(req.body);
    if (!(await store.event(event_id)))
      throw new AppError(404, "Мероприятие не найдено");
    const result = await store.transaction(async () => {
      const found = await store.searchTickets(event_id, query, demo);
      for (const order of found.orders)
        order.group = await store.orderWristbands(order.id);
      return found;
    });
    res.json(result);
  });
  app.get("/api/wristbands/summary", staff, async (req, res) => {
    const eventId = z.string().min(1).max(100).parse(req.query.event_id);
    if (!(await store.event(eventId)))
      throw new AppError(404, "Мероприятие не найдено");
    res.json({
      ...(await store.wristbandSummary(eventId, demo)),
      updated_at: now(),
    });
  });
  app.post("/api/wristbands/preview", staff, async (req, res) => {
    const { event_id, code } = checkinInput.parse(req.body);
    const t = await store.previewWristbands(code, event_id, demo);
    res.json({ ...checkinResponse(t), code, phone: t.phone });
  });
  app.post("/api/wristbands/group", staff, async (req, res) => {
    const input = checkinInput
      .extend({
        quantity: z.number().int().min(1).max(10),
        expected_checked: z.number().int().min(0).max(10),
        request_id: z.uuid(),
      })
      .parse(req.body);
    res.json(
      checkinResponse(
        await store.issueWristbands(
          input.code,
          input.event_id,
          input.quantity,
          input.expected_checked,
          input.request_id,
          req.staff.actor,
          demo,
        ),
      ),
    );
  });
  app.get("/api/checkin/summary", staff, async (req, res) => {
    const eventId = z.string().max(100).parse(req.query.event_id);
    if (!(await store.event(eventId)))
      throw new AppError(404, "Мероприятие не найдено");
    res.json({ ...(await store.attendance(eventId, demo)), updated_at: now() });
  });
  app.post("/api/checkin", staff, async (req, res) => {
    const { event_id, code } = checkinInput.parse(req.body);
    res.json(
      checkinResponse(
        await store.checkin(code, event_id, req.staff.actor, demo),
      ),
    );
  });
  app.post("/api/checkin/preview", staff, async (req, res) => {
    const { event_id, code } = checkinInput.parse(req.body);
    const t = await store.previewCheckin(code, event_id, demo);
    res.json({ ...checkinResponse(t), code, phone: t.phone });
  });
  app.post("/api/checkin/group", staff, async (req, res) => {
    const input = checkinInput
      .extend({
        quantity: z.number().int().min(1).max(10),
        expected_checked: z.number().int().min(0).max(10),
        request_id: z.uuid(),
      })
      .parse(req.body);
    const t = await store.checkinGroup(
      input.code,
      input.event_id,
      input.quantity,
      input.expected_checked,
      input.request_id,
      req.staff.actor,
      demo,
    );
    res.json(checkinResponse(t));
  });
  app.use("/api", (_req, _res, next) => next(new AppError(404, "Не найдено")));
  if (store.db.kind === "postgres")
    app.get("/media/:filename", async (req, res) => {
      if (!/^[a-f0-9]{48}\.(png|jpg|webp)$/.test(req.params.filename))
        throw new AppError(404, "Не найдено");
      const media = await store.get(
        "SELECT mime,content FROM media WHERE filename=?",
        req.params.filename,
      );
      if (!media) throw new AppError(404, "Не найдено");
      res
        .set("Cache-Control", "public, max-age=31536000, immutable")
        .type(media.mime)
        .send(media.content);
    });
  app.use(
    "/media",
    express.static(mediaDir, {
      immutable: true,
      maxAge: "1y",
      dotfiles: "deny",
    }),
  );
  app.get(["/", "/e/:slug"], async (req, res, next) => {
    if (!req.params.slug && typeof req.query.event !== "string") return next();
    const event = await store.get(
      req.params.slug
        ? "SELECT e.title,e.subtitle,e.venue,e.hero_image FROM events e LEFT JOIN promotion_events a ON a.event_id=e.id WHERE (a.slug=? OR e.id=?) AND e.published=1 ORDER BY CASE WHEN a.slug=? THEN 0 ELSE 1 END LIMIT 1"
        : "SELECT title,subtitle,venue,hero_image FROM events WHERE id=? AND published=1",
      ...(req.params.slug
        ? [req.params.slug, req.params.slug, req.params.slug]
        : [req.query.event]),
    );
    if (!event)
      return req.params.slug
        ? res.status(404).sendFile(resolve("dist/index.html"))
        : next();
    const escape = (value) =>
      String(value).replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
    const title = escape(`${event.title} · ${event.venue}`);
    const description = escape(event.subtitle);
    const image = escape(new URL(event.hero_image, origin).href);
    const html = await readFile(resolve("dist/index.html"), "utf8");
    res
      .type("html")
      .set("Cache-Control", "no-cache")
      .send(
        html
          .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
          .replace(
            /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
            () => `<meta name="description" content="${description}" />`,
          )
          .replace(
            "</head>",
            () =>
              `<meta property="og:title" content="${title}" /><meta property="og:description" content="${description}" /><meta property="og:image" content="${image}" /></head>`,
          ),
      );
  });
  app.use(express.static(resolve("dist")));
  app.get("/test-lending", (_req, res) =>
    res
      .set("X-Robots-Tag", "noindex, nofollow")
      .sendFile(resolve("dist/index.html")),
  );
  app.get("/{*path}", (_req, res) => res.sendFile(resolve("dist/index.html")));
  app.use((err, _req, res, _next) => {
    const status = err instanceof z.ZodError ? 400 : err.status || 500;
    if (status >= 500) console.error("Request failed", err.code || err.name);
    res.status(status).json({
      ...(err instanceof AppError && err.code ? { code: err.code } : {}),
      error:
        err instanceof z.ZodError
          ? "Проверьте заполнение полей"
          : status < 500
            ? err.message
            : "Не удалось выполнить запрос. Попробуйте позже.",
    });
  });
  let busy = false;
  const tick = async () => {
    if (!primary || busy) return;
    busy = true;
    try {
      await recover();
      await store.run(
        "UPDATE orders SET status='expired' WHERE mode='demo' AND status='pending' AND expires_at<?",
        now(),
      );
      const candidates = await store.all(
        "SELECT id FROM orders WHERE operation_id IS NOT NULL AND status IN ('pending','unknown','expired','cancelled') AND check_attempts<150 AND (checked_at IS NULL OR checked_at<?) ORDER BY checked_at LIMIT 4",
        new Date(Date.now() - 30000).toISOString(),
      );
      await Promise.allSettled(candidates.map((o) => reconcile(o.id)));
      await processOutbox(store, origin, demo);
      await store.run("DELETE FROM sessions WHERE expires_at<?", Date.now());
    } finally {
      busy = false;
    }
  };
  let activeTick = Promise.resolve();
  const timer =
    testing || !primary
      ? null
      : setInterval(() => {
          if (!busy)
            activeTick = tick().catch(() =>
              console.error("Background processing failed"),
            );
        }, 15000);
  return {
    app,
    store,
    tick,
    close: async () => {
      if (timer) clearInterval(timer);
      await activeTick;
      await store.db.close();
    },
  };
}
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const { app, close } = await createApp();
  const port = Number(process.env.PORT || 8787);
  const host = process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1";
  const server = app.listen(port, host, () =>
    console.log(`Chaika Events API http://${host}:${port}`),
  );
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 25000).unref();
    server.close(async () => {
      try {
        await close();
        clearTimeout(deadline);
      } catch {
        console.error("Shutdown failed");
        process.exitCode = 1;
      }
    });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
