import { z } from "zod";
import { createHash } from "node:crypto";

const moneySchema = z.number().int().min(100).max(100000000);
export const ticketOptionsSchema = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
      label: z.string().trim().min(2).max(100),
      surcharge: z.number().int().min(0).max(100000000),
    }),
  )
  .max(10)
  .refine(
    (rows) =>
      (!rows.length || rows[0].surcharge === 0) &&
      new Set(rows.map((row) => row.id)).size === rows.length,
    "Первый вариант — без доплаты; идентификаторы вариантов не должны повторяться",
  );
export const ticketItemsSchema = z
  .array(
    z.object({
      ticket_option: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
      quantity: z.number().int().min(1).max(10),
    }),
  )
  .min(1)
  .max(10)
  .refine(
    (items) =>
      new Set(items.map((item) => item.ticket_option)).size === items.length,
    "Категория билета не должна повторяться",
  );

export function validateTicketSelection(quantity, optionId, items) {
  if (items === undefined) return;
  ticketItemsSchema.parse(items);
  if (
    optionId ||
    items.reduce((sum, item) => sum + item.quantity, 0) !== quantity ||
    quantity > 10
  )
    throw new Error("Проверьте категории и количество билетов");
}

// Allocate the common seat/price tiers once, then attach each category's surcharge.
export function categoryLines(event, lines, items) {
  const options = readTicketOptions(event.ticket_options);
  if (
    items.some(
      (item) => !options.some((option) => option.id === item.ticket_option),
    )
  )
    throw new Error("Вариант билета не найден для этого мероприятия");
  const selection = options.flatMap((option) => {
    const item = items.find((item) => item.ticket_option === option.id);
    return item ? [{ ...option, quantity: item.quantity }] : [];
  });
  let index = 0,
    used = 0;
  const priced = selection.flatMap((option) => {
    let remaining = option.quantity;
    const result = [];
    while (remaining > 0) {
      const line = lines[index];
      if (!line) throw new Error("Проверьте количество билетов");
      const quantity = Math.min(remaining, line.quantity - used);
      const unit_price = line.unit_price + option.surcharge;
      result.push({
        ...line,
        ticket_option: option.id,
        ticket_label: option.label,
        quantity,
        unit_price,
        total: quantity * unit_price,
      });
      remaining -= quantity;
      used += quantity;
      if (used === line.quantity) {
        index++;
        used = 0;
      }
    }
    return result;
  });
  return {
    lines: priced,
    ticket_option: selection.length === 1 ? selection[0].id : "",
    ticket_label:
      selection.length === 1
        ? selection[0].label
        : selection
            .map((option) => `${option.label} × ${option.quantity}`)
            .join(" · "),
  };
}

export const readTicketOptions = (raw) =>
  ticketOptionsSchema.parse(
    raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : [],
  );

export function ticketOption(event, id = "") {
  const options = readTicketOptions(event.ticket_options);
  const selected = id ? options.find((option) => option.id === id) : options[0];
  if (id && !selected)
    throw new Error("Вариант билета не найден для этого мероприятия");
  return selected || null;
}
export const priceScheduleSchema = z
  .array(
    z.object({
      starts_at: z.iso
        .datetime({ offset: true })
        .transform((value) => new Date(value).toISOString()),
      price: moneySchema,
    }),
  )
  .max(30)
  .refine(
    (rows) => new Set(rows.map((row) => row.starts_at)).size === rows.length,
    "В расписании не может быть двух цен на один момент времени",
  )
  .transform((rows) =>
    rows.sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
  );
export const promoCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-ZА-ЯЁ0-9_-]{2,32}$/,
    "Промокод: от 2 до 32 букв, цифр, дефисов или подчёркиваний",
  );
export const promoCodesSchema = z
  .array(
    z
      .object({
        code: promoCodeSchema,
        kind: z.enum(["fixed", "percent"]),
        // Fixed values are kopecks; percent values are hundredths of a percent.
        value: z.number().int().min(1).max(100000000),
        active: z.boolean(),
        limit_scope: z.enum(["orders", "tickets"]).default("orders"),
        max_uses: z.number().int().min(1).max(1000000).nullable().default(null),
        starts_at: z.iso
          .datetime({ offset: true })
          .transform((v) => new Date(v).toISOString())
          .nullable()
          .default(null),
        ends_at: z.iso
          .datetime({ offset: true })
          .transform((v) => new Date(v).toISOString())
          .nullable()
          .default(null),
      })
      .refine(
        (promo) =>
          promo.kind === "fixed" ? promo.value >= 100 : promo.value <= 9900,
        "Скидка: от 1 ₽ либо от 0,01% до 99%",
      )
      .refine(
        (promo) =>
          !promo.starts_at || !promo.ends_at || promo.starts_at < promo.ends_at,
        "Окончание промокода должно быть позже начала",
      ),
  )
  .max(100)
  .refine(
    (rows) => new Set(rows.map((row) => row.code)).size === rows.length,
    "Промокоды не должны повторяться",
  );
export const readSchedule = (raw) =>
  priceScheduleSchema.parse(
    raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : [],
  );
export const readPromos = (raw) =>
  promoCodesSchema.parse(
    raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : [],
  );

export function scheduledLines(lines, schedule, at = Date.now()) {
  const current = schedule
    .filter((row) => Date.parse(row.starts_at) <= at)
    .at(-1);
  return current
    ? lines.map((line) => ({
        ...line,
        unit_price: current.price,
        total: current.price * line.quantity,
      }))
    : lines;
}

export function discountedQuote(quantity, lines, promo, eligible = quantity) {
  const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
  let remaining = eligible;
  const discounted = promo
    ? lines.flatMap((line) => {
        const count = Math.min(remaining, line.quantity);
        remaining -= count;
        if (!count) return [line];
        const discount =
          promo.kind === "fixed"
            ? promo.value
            : Math.round((line.unit_price * promo.value) / 10000);
        const unit_price = line.unit_price - discount;
        if (unit_price < 100)
          throw new Error("Цена билета после скидки должна быть не меньше 1 ₽");
        const discountedLine = {
          ...line,
          quantity: count,
          base_unit_price: line.unit_price,
          unit_price,
          total: unit_price * count,
        };
        return count === line.quantity
          ? [discountedLine]
          : [
              discountedLine,
              {
                ...line,
                quantity: line.quantity - count,
                total: (line.quantity - count) * line.unit_price,
              },
            ];
      })
    : lines;
  const total = discounted.reduce((sum, line) => sum + line.total, 0);
  return {
    quantity,
    lines: discounted,
    total,
    subtotal,
    discount_total: subtotal - total,
    promo: promo
      ? {
          code: promo.code,
          kind: promo.kind,
          value: promo.value,
          limit_scope: promo.limit_scope || "orders",
          max_uses: promo.max_uses ?? null,
          discounted_quantity: eligible,
        }
      : null,
  };
}

export const pricingUpdateSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  schedule: priceScheduleSchema.optional(),
  promos: promoCodesSchema.optional(),
  tiers: z
    .array(
      z.object({
        quantity: z.number().int().min(1).max(100000),
        price: z.number().int().min(100).max(100000000),
      }),
    )
    .min(1)
    .max(10)
    .refine(
      (tiers) => tiers.reduce((n, tier) => n + tier.quantity, 0) <= 100000,
      "Общее количество билетов не должно превышать 100 000",
    ),
});

export const pricingRevision = (event) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        event.price,
        event.capacity,
        readTiers(event.price_tiers),
        readSchedule(event.price_schedule),
        readPromos(event.promo_codes),
      ]),
    )
    .digest("hex");

// Assign legacy orders to their existing quotas before editing the policy.
// Stored amounts remain authoritative, even if they differ from today's prices.
export function pricingAllocations(tiers, orders) {
  const legacyUsed = tiers.map(() => 0);
  return orders.map((order) => {
    if (order.price_breakdown)
      return {
        order,
        lines: orderPriceLines(order).map((line) =>
          tiers.length === 1 ? { ...line, tier: 0 } : line,
        ),
      };
    const lines = allocate(tiers, legacyUsed, order.quantity).map((line) => {
      legacyUsed[line.tier] += line.quantity;
      return {
        ...line,
        unit_price: order.unit_price,
        total: line.quantity * order.unit_price,
      };
    });
    orderPriceLines({ ...order, price_breakdown: JSON.stringify(lines) });
    return { order, lines };
  });
}

export const priceTiersSchema = z
  .array(
    z.object({
      up_to: z.number().int().min(1).max(100000).nullable(),
      price: z.number().int().min(100).max(100000000),
    }),
  )
  .min(2)
  .max(10)
  .refine(
    (tiers) =>
      tiers.every(
        (tier, index) =>
          (index === tiers.length - 1
            ? tier.up_to === null
            : tier.up_to !== null) &&
          (!index ||
            ((tier.up_to === null || tier.up_to > tiers[index - 1].up_to) &&
              tier.price > tiers[index - 1].price)),
      ),
    "Ступени должны идти по возрастанию, последняя — без верхней границы",
  );

export function readTiers(raw) {
  return raw
    ? priceTiersSchema.parse(typeof raw === "string" ? JSON.parse(raw) : raw)
    : null;
}

export function allocate(tiers, used, quantity) {
  let remaining = quantity;
  const lines = [];
  for (let index = 0; index < tiers.length && remaining; index++) {
    const tier = tiers[index];
    const capacity =
      tier.up_to === null
        ? Infinity
        : tier.up_to - (tiers[index - 1]?.up_to || 0);
    const count = Math.min(
      remaining,
      Math.max(0, capacity - (used[index] || 0)),
    );
    if (count)
      lines.push({
        tier: index,
        quantity: count,
        unit_price: tier.price,
        total: count * tier.price,
      });
    remaining -= count;
  }
  return lines;
}

// Historical fixed-price orders consume the earliest places without repricing them.
export function tierUsage(tiers, orders) {
  const used = tiers.map(() => 0);
  let legacy = 0;
  for (const order of orders) {
    if (!order.price_breakdown) legacy += order.quantity;
    else
      for (const line of JSON.parse(order.price_breakdown)) {
        if (
          !Number.isInteger(line.tier) ||
          !tiers[line.tier] ||
          !Number.isSafeInteger(line.quantity) ||
          line.quantity < 1
        )
          throw new Error("Некорректная сохранённая ценовая ступень");
        used[line.tier] += line.quantity;
      }
  }
  // Legacy sales always precede the introduction of the policy.
  const legacyLines = allocate(tiers, [], legacy);
  for (const line of legacyLines) used[line.tier] += line.quantity;
  return used;
}

export function orderPriceLines(order) {
  const lines = order.price_breakdown
    ? JSON.parse(order.price_breakdown)
    : [
        {
          quantity: order.quantity,
          unit_price: order.unit_price,
          total: order.total,
        },
      ];
  if (
    !Array.isArray(lines) ||
    !lines.length ||
    lines.some(
      (line) =>
        !Number.isSafeInteger(line.quantity) ||
        line.quantity < 1 ||
        !Number.isSafeInteger(line.unit_price) ||
        line.unit_price < 0 ||
        line.total !== line.quantity * line.unit_price,
    ) ||
    lines.reduce((n, line) => n + line.quantity, 0) !== order.quantity ||
    lines.reduce((n, line) => n + line.total, 0) !== order.total
  ) {
    throw new Error("Некорректная сохранённая стоимость заказа");
  }
  return lines;
}
