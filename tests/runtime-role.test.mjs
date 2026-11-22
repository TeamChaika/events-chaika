import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openDatabase } from "../server/database.mjs";
import { createApp } from "../server/index.mjs";

async function withDatabase(testFn) {
  const dir = await mkdtemp(join(tmpdir(), "chaika-events-role-"));
  const options = {
    dbPath: join(dir, "events.sqlite"),
    databaseUrl: "",
    testing: true,
  };
  try {
    await testFn(options);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function withHttp(app, testFn) {
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    await testFn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((done, fail) =>
      server.close((error) => (error ? fail(error) : done())),
    );
  }
}

test("standby starts without initializing the schema and rejects order intake", async () => {
  await withDatabase(async (options) => {
    const standby = await createApp({ ...options, runtimeRole: "standby" });
    try {
      const db = await openDatabase(options.dbPath, "");
      try {
        assert.equal(
          await db.get("SELECT name FROM sqlite_master WHERE name='events'"),
          undefined,
        );
      } finally {
        await db.close();
      }
      await withHttp(standby.app, async (url) => {
        const ready = await fetch(`${url}/api/health`);
        assert.equal(ready.status, 200);
        assert.deepEqual(await ready.json(), {
          status: "ok",
          runtime_role: "standby",
        });
        const order = await fetch(`${url}/api/orders`, { method: "POST" });
        assert.equal(order.status, 503);
      });
    } finally {
      await standby.close();
    }
  });
});

test("web role serves an initialized database without publishing or running the worker", async () => {
  await withDatabase(async (options) => {
    const primary = await createApp(options);
    try {
      await primary.store.run(
        "INSERT INTO sessions(id,role,expires_at) VALUES (?,?,?)",
        "stale",
        "admin",
        1,
      );
      await primary.store.db.exec(
        "CREATE TRIGGER reject_publication BEFORE INSERT ON legal_documents BEGIN SELECT RAISE(ABORT, 'web role published a document'); END",
      );
    } finally {
      await primary.close();
    }
    const web = await createApp({ ...options, runtimeRole: "web" });
    try {
      await web.tick();
      assert.ok(
        await web.store.get("SELECT id FROM sessions WHERE id='stale'"),
      );
      await withHttp(web.app, async (url) => {
        const response = await fetch(`${url}/api/events`);
        assert.equal(response.status, 200);
      });
    } finally {
      await web.close();
    }
  });
});

test("an invalid role fails closed instead of starting the primary worker", async () => {
  await withDatabase(async (options) => {
    await assert.rejects(async () => {
      const app = await createApp({ ...options, runtimeRole: "typo" });
      await app.close();
    }, /EVENTS_RUNTIME_ROLE/);
  });
});
