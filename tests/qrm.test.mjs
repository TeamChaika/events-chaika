import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStatus,
  paymentLink,
  readStatus,
  createPayment,
  checkMerchant,
  providerConfig,
} from "../server/qrm.mjs";
import { randomUUID } from "node:crypto";
import { discountedQuote } from "../server/pricing.mjs";

test("status schema requires an exact integer amount", () => {
  assert.deepEqual(
    parseStatus({
      results: { operation_status_code: 5, operation_sum: 500000 },
    }),
    { operation_status_code: 5, operation_sum: 500000 },
  );
  assert.throws(() =>
    parseStatus({
      results: { operation_status_code: 5, operation_sum: "500000" },
    }),
  );
});
test("live terminal must match pinned merchant and have an active subscription", async (t) => {
  const previous = { ...process.env },
    original = global.fetch;
  Object.assign(process.env, {
    QRM_API_BASE_URL: "https://app.qrm.ooo",
    QRM_LIVE_API_KEY: "fixture",
    QRM_EXPECTED_MERCHANT_ID: "expected",
  });
  t.after(() => {
    global.fetch = original;
    for (const key of [
      "QRM_API_BASE_URL",
      "QRM_LIVE_API_KEY",
      "QRM_EXPECTED_MERCHANT_ID",
    ])
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  });
  const merchant = {
    merchant_id: "expected",
    firm_name: "Fixture",
    qrt_is_b2c: true,
    requires_receipt: false,
    subscription_end_date: "2099-01-01",
  };
  global.fetch = async () =>
    Response.json({ ...merchant, merchant_id: "another" });
  await assert.rejects(checkMerchant("live"), /получатель/);
  global.fetch = async () =>
    Response.json({ ...merchant, subscription_end_date: "2020-01-01" });
  await assert.rejects(checkMerchant("live"), /не готов/);
  global.fetch = async () => Response.json(merchant);
  assert.equal((await checkMerchant("live")).merchant_id, "expected");
});
test("payment URLs reject untrusted domains and dangerous protocols", () => {
  assert.equal(
    paymentLink("https://qr.nspk.ru/test"),
    "https://qr.nspk.ru/test",
  );
  assert.equal(
    paymentLink("https://app.k1pay.ru/payment-page/test/"),
    "https://app.k1pay.ru/payment-page/test/",
  );
  for (const u of [
    "javascript:alert(1)",
    "http://qr.nspk.ru/test",
    "https://nspk.ru.evil.example/a",
    "https://user:pass@qr.nspk.ru/a",
    "https://app.k1pay.ru.evil.example/a",
    "https://untrusted.k1pay.ru/a",
    "http://app.k1pay.ru/a",
    "https://user:pass@app.k1pay.ru/a",
    "https://app.k1pay.ru:8443/a",
  ])
    assert.throws(() => paymentLink(u));
});
test("K1Pay accepts only the exact API origin and preserves saved credentials", () => {
  const account = {
    host: "https://app.k1pay.ru",
    key: "fixture",
    merchantId: "livadia",
  };
  assert.deepEqual(providerConfig("live", account), account);
  assert.equal(
    providerConfig("sandbox", account).host,
    "https://app.devwapiserv.qrm.ooo",
  );
  for (const host of [
    "https://app.k1pay.ru.evil.example",
    "https://untrusted.k1pay.ru",
    "http://app.k1pay.ru",
    "https://user:pass@app.k1pay.ru",
    "https://app.k1pay.ru:8443",
    "https://app.k1pay.ru/path",
    "https://app.k1pay.ru/?key=test",
    "https://app.k1pay.ru/#test",
  ])
    assert.throws(() => providerConfig("live", { ...account, host }));
});
test("K1Pay creates and checks a payment on the selected terminal without redirects", async (t) => {
  const original = global.fetch;
  t.after(() => {
    global.fetch = original;
  });
  const account = {
    host: "https://app.k1pay.ru",
    key: "livadia-fixture",
    merchantId: "livadia",
  };
  const operationId = randomUUID();
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers["X-Api-Key"], account.key);
    assert.equal(init.redirect, "error");
    if (url.endsWith("/users/check-api-key/"))
      return Response.json({
        merchant_id: account.merchantId,
        firm_name: "Fixture",
        qrt_is_b2c: true,
        requires_receipt: false,
        subscription_end_date: "2099-01-01",
      });
    if (url.endsWith("/operations/qr-code/"))
      return Response.json({
        results: {
          operation_id: operationId,
          qr_link: "https://qr.nspk.ru/fixture",
          payment_page_link: `https://app.k1pay.ru/payment-page/${operationId}/`,
        },
      });
    return Response.json({
      results: { operation_status_code: 5, operation_sum: 800000 },
    });
  };
  const payment = await createPayment(
    {
      id: randomUUID(),
      mode: "live",
      total: 800000,
      unit_price: 800000,
      quantity: 1,
      webhook_token: "fixture",
      access_token: "fixture",
    },
    { title: "Fixture" },
    "https://events.example.com",
    account,
  );
  assert.equal(payment.merchantId, account.merchantId);
  assert.equal(
    payment.paymentUrl,
    `https://app.k1pay.ru/payment-page/${operationId}/`,
  );
  assert.equal(
    (await readStatus(operationId, "live", account)).operation_sum,
    800000,
  );
  assert.deepEqual(calls, [
    `${account.host}/users/check-api-key/`,
    `${account.host}/operations/qr-code/`,
    `${account.host}/api/v2/sse-operations/${operationId}/qr-status/`,
  ]);
});
test("chunked SSE with keepalive is parsed and closed", async (t) => {
  const original = global.fetch;
  const old = process.env.QRM_API_KEY;
  process.env.QRM_API_KEY = "fixture-key";
  let cancelled = false;
  t.after(() => {
    global.fetch = original;
    if (old === undefined) delete process.env.QRM_API_KEY;
    else process.env.QRM_API_KEY = old;
  });
  global.fetch = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const text of [
            ": heartbeat\r\n\r\n",
            'data: {"results":{"operation_status_code":',
            '5,"operation_sum":1000000}}\r\n\r\n',
          ])
            c.enqueue(new TextEncoder().encode(text));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  assert.equal(
    (await readStatus(randomUUID(), "sandbox")).operation_sum,
    1000000,
  );
  assert.equal(cancelled, true);
});
test("QRM creation preflights terminal, uses kopecks and correlates callback", async (t) => {
  const original = global.fetch;
  const old = process.env.QRM_API_KEY;
  process.env.QRM_API_KEY = "fixture-key";
  const calls = [];
  t.after(() => {
    global.fetch = original;
    if (old === undefined) delete process.env.QRM_API_KEY;
    else process.env.QRM_API_KEY = old;
  });
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify(
        url.includes("check-api-key")
          ? {
              merchant_id: "test-merchant",
              firm_name: "Fixture",
              qrt_is_b2c: true,
              requires_receipt: false,
            }
          : {
              results: {
                operation_id: randomUUID(),
                qr_link: "https://qr.nspk.ru/fixture",
              },
            },
      ),
      { headers: { "Content-Type": "application/json" } },
    );
  };
  const order = {
    id: randomUUID(),
    mode: "sandbox",
    total: 1000000,
    unit_price: 500000,
    quantity: 2,
    webhook_token: "test-token",
    access_token: "access-token",
    email: "qa@example.com",
    ticket_label: "С винным сопровождением",
  };
  await createPayment(
    order,
    { title: "Тестовое событие" },
    "https://events.example.com",
  );
  assert.equal(calls.length, 2);
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.sum, 1000000);
  assert.match(body.payment_purpose, /^[A-Za-z0-9 -]+$/);
  assert.ok(body.payment_purpose.length <= 140);
  assert.equal(body.nomenclature[0].price, 500000);
  assert.match(body.nomenclature[0].name, /С винным сопровождением/);
  assert.ok(body.notification_url.includes(order.id));
  calls.length = 0;
  const lines = [
    { tier: 0, quantity: 2, unit_price: 500000, total: 1000000 },
    { tier: 1, quantity: 1, unit_price: 800000, total: 800000 },
  ];
  await createPayment(
    {
      ...order,
      quantity: 3,
      total: 1800000,
      price_breakdown: JSON.stringify(lines),
    },
    { title: "Тестовое событие" },
    "https://events.example.com",
  );
  const mixed = JSON.parse(calls[1].init.body);
  assert.equal(mixed.sum, 1800000);
  assert.deepEqual(
    mixed.nomenclature.map((l) => [l.count, l.price, l.amount]),
    [
      [2, 500000, 1000000],
      [1, 800000, 800000],
    ],
  );
  calls.length = 0;
  const reduced = discountedQuote(3, lines, {
    code: "TEST",
    kind: "fixed",
    value: 100000,
  });
  await createPayment(
    {
      ...order,
      quantity: 3,
      total: reduced.total,
      price_breakdown: JSON.stringify(reduced.lines),
    },
    { title: "Тестовое событие" },
    "https://events.example.com",
  );
  const discounted = JSON.parse(calls[1].init.body);
  assert.equal(discounted.sum, 1500000);
  assert.deepEqual(
    discounted.nomenclature.map((l) => [l.count, l.price, l.amount]),
    [
      [2, 400000, 800000],
      [1, 700000, 700000],
    ],
  );
  calls.length = 0;
  await assert.rejects(
    createPayment(
      {
        ...order,
        quantity: 3,
        total: 1,
        price_breakdown: JSON.stringify(lines),
      },
      { title: "Тест" },
      "https://events.example.com",
    ),
  );
  assert.equal(
    calls.length,
    0,
    "invalid saved totals must not reach the provider",
  );
});
test("live creation follows the terminal's receipt and nomenclature settings", async (t) => {
  const previous = { ...process.env },
    original = global.fetch;
  Object.assign(process.env, {
    QRM_API_BASE_URL: "https://app.qrm.ooo",
    QRM_LIVE_API_KEY: "fixture",
    QRM_EXPECTED_MERCHANT_ID: "expected",
  });
  t.after(() => {
    global.fetch = original;
    for (const key of [
      "QRM_API_BASE_URL",
      "QRM_LIVE_API_KEY",
      "QRM_EXPECTED_MERCHANT_ID",
    ])
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  });
  let receipt = false,
    body;
  global.fetch = async (url, init) => {
    if (url.includes("check-api-key"))
      return Response.json({
        merchant_id: "expected",
        firm_name: "Fixture",
        qrt_is_b2c: true,
        requires_receipt: receipt,
        is_nomenclature: false,
        subscription_end_date: "2099-01-01",
      });
    body = JSON.parse(init.body);
    return Response.json({
      results: {
        operation_id: randomUUID(),
        qr_link: "https://qr.nspk.ru/fixture",
      },
    });
  };
  const order = {
    id: randomUUID(),
    mode: "live",
    total: 500000,
    unit_price: 500000,
    quantity: 1,
    email: "qa@example.com",
    webhook_token: "fixture",
    access_token: "fixture",
  };
  await createPayment(
    order,
    { title: "Ночь · «Луны»" },
    "https://events.example.com",
  );
  assert.equal(body.customer_email, undefined);
  assert.equal(body.nomenclature, undefined);
  assert.match(body.payment_purpose, /^[A-Za-z0-9 -]+$/);
  receipt = true;
  await createPayment(
    order,
    { title: "А".repeat(100) },
    "https://events.example.com",
  );
  assert.equal(body.customer_email, order.email);
  assert.equal(body.nomenclature[0].name.length, 100);
  assert.equal(body.nomenclature[0].amount, 500000);
});

test("mixed tickets send one payment with separate category names and exact amounts to QRM", async (t) => {
  const keys = [
    "QRM_API_BASE_URL",
    "QRM_LIVE_API_KEY",
    "QRM_EXPECTED_MERCHANT_ID",
  ];
  const previous = Object.fromEntries(
    keys.map((key) => [key, process.env[key]]),
  );
  const original = global.fetch;
  Object.assign(process.env, {
    QRM_API_BASE_URL: "https://app.k1pay.ru",
    QRM_LIVE_API_KEY: "fixture",
    QRM_EXPECTED_MERCHANT_ID: "expected",
  });
  t.after(() => {
    global.fetch = original;
    for (const key of keys)
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  });
  let creations = 0;
  global.fetch = async (url, init) => {
    if (String(url).includes("check-api-key"))
      return Response.json({
        merchant_id: "expected",
        firm_name: "Fixture",
        qrt_is_b2c: true,
        requires_receipt: true,
        is_nomenclature: true,
        subscription_end_date: "2099-01-01",
      });
    creations++;
    const body = JSON.parse(init.body);
    assert.equal(body.sum, 5200000);
    assert.deepEqual(
      body.nomenclature.map((line) => [
        line.name,
        line.count,
        line.price,
        line.amount,
      ]),
      [
        ["Билет: Богемные истории · Взрослый", 2, 2000000, 4000000],
        ["Билет: Богемные истории · Детский", 1, 1200000, 1200000],
      ],
    );
    return Response.json({
      results: {
        operation_id: randomUUID(),
        qr_link: "https://qr.nspk.ru/fixture",
      },
    });
  };
  const lines = [
    {
      ticket_option: "adult",
      ticket_label: "Взрослый",
      quantity: 2,
      unit_price: 2000000,
      total: 4000000,
    },
    {
      ticket_option: "child",
      ticket_label: "Детский",
      quantity: 1,
      unit_price: 1200000,
      total: 1200000,
    },
  ];
  await createPayment(
    {
      id: randomUUID(),
      mode: "live",
      quantity: 3,
      unit_price: 2000000,
      total: 5200000,
      price_breakdown: JSON.stringify(lines),
      ticket_label: "Взрослый × 2 · Детский × 1",
      email: "qa@example.com",
      webhook_token: "fixture",
      access_token: "fixture",
    },
    { title: "Богемные истории" },
    "https://events.example.com",
  );
  assert.equal(creations, 1);
});
