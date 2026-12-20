const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createConnectors } = require("../src/chat-connectors");
const { settingsChanges, createSerialQueue } = require("../src/service-lifecycle");
const { createOAuthRenewal } = require("../src/oauth-renewal");
const { writeConfig, decodeConfig } = require("../src/credential-store");
const { pruneMessages } = require("../src/vr-rendering");
const { layoutOptions, laneFor } = require("../src/renderer/chat-layout");
const { donationMessage } = require("../src/support-events");
const { createDemoChat } = require("../src/demo-chat");

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function connectors(overrides) {
  return createConnectors({ status() {}, message() {}, debugLog() {}, cleanError: String, shortYouTubeSource: String, ...overrides });
}

test("appearance saves leave chat and services running", () => {
  const previous = { twitchChannels: ["one"], fontScale: 1 };
  assert.deepEqual(settingsChanges(previous, { ...previous, fontScale: 1.2 }), { chat: false, vr: false, alerts: false, control: false, appearance: true });
  assert.equal(settingsChanges(previous, previous, true).chat, true);
  assert.equal(settingsChanges(previous, { ...previous, twitchChannels: ["two"] }).chat, true);
});

test("settings operations are serialized even after a failure", async () => {
  const queue = createSerialQueue();
  const order = [];
  const gate = deferred();
  const first = queue(async () => { order.push(1); await gate.promise; throw new Error("failure"); });
  const second = queue(() => order.push(2));
  await Promise.resolve();
  assert.deepEqual(order, [1]);
  gate.resolve();
  await assert.rejects(first);
  await second;
  assert.deepEqual(order, [1, 2]);
});

test("stopping Twitch during emote loading prevents a later connection", async () => {
  const gate = deferred();
  let connections = 0;
  const { createTwitchConnector } = connectors({ refreshGlobalEmoteCaches: () => gate.promise, tmi: { Client: class { constructor() { connections++; } } } });
  const connector = createTwitchConnector(["one"]);
  const start = connector.start();
  await connector.stop();
  gate.resolve();
  await start;
  assert.equal(connections, 0);
});

test("stopping Kick during room lookup prevents opening a socket", async () => {
  const gate = deferred();
  let connections = 0;
  const { createKickConnector } = connectors({ fetchKickChatroomId: () => gate.promise, WebSocket: class { constructor() { connections++; } } });
  const connector = createKickConnector("one");
  const start = connector.start();
  await connector.stop();
  gate.resolve(123);
  await start;
  assert.equal(connections, 0);
});

test("Kick protocol errors are connection statuses, never viewer messages", async () => {
  let socket;
  const messages = [];
  const statuses = [];
  class Socket extends EventEmitter {
    constructor() { super(); socket = this; }
    send() {}
    close() { this.emit("close"); }
  }
  const { createKickConnector } = connectors({ WebSocket: Socket, fetchKickChatroomId: async () => 123, parseJson: (value) => typeof value === "string" ? JSON.parse(value) : value, parseKickMessage: (data) => ({ author: "viewer", text: data.message }), message: (item) => messages.push(item), status: (...args) => statuses.push(args), KICK_RETRY_MS: 30000 });
  const connector = createKickConnector("one");
  await connector.start();
  try {
    socket.emit("message", JSON.stringify({ event: "pusher:error", data: { message: "App key not in this cluster" } }));
    assert.equal(messages.length, 0);
    assert.deepEqual(statuses.at(-1), ["Kick one", "error", "App key not in this cluster"]);
  } finally { await connector.stop(); }
});

test("YouTube discards messages returned after connector shutdown", async () => {
  const gate = deferred();
  const entered = deferred();
  let messages = 0;
  const { createYouTubeConnector } = connectors({ resolveYouTubeTarget: async () => ({ label: "one" }), fetchYouTubeLivePage: async () => ({ liveId: "one" }), fetchYouTubeChat: () => { entered.resolve(); return gate.promise; }, message: () => messages++ });
  const connector = createYouTubeConnector("one");
  const start = connector.start();
  await entered.promise;
  await connector.stop();
  gate.resolve([[{ id: "late" }], "next"]);
  await start;
  assert.equal(messages, 0);
});

test("YouTube never polls while a previous request is pending", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = deferred();
  const entered = deferred();
  let requests = 0;
  const { createYouTubeConnector } = connectors({
    resolveYouTubeTarget: async () => ({ label: "one" }),
    fetchYouTubeLivePage: async () => ({ liveId: "one" }),
    fetchYouTubeChat: () => {
      requests++;
      if (requests === 1) return Promise.resolve([[], "next"]);
      entered.resolve();
      return gate.promise;
    }
  });
  const connector = createYouTubeConnector("one");
  await connector.start();
  t.mock.timers.tick(1250);
  await entered.promise;
  t.mock.timers.tick(10000);
  assert.equal(requests, 2);
  await connector.stop();
  gate.resolve([[], "next"]);
});

test("Twitch has exactly one retry for a failed connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  class Client extends EventEmitter {
    async connect() { attempts++; this.emit("disconnected", "failure"); throw new Error("failure"); }
    async disconnect() {}
  }
  const { createTwitchConnector } = connectors({ tmi: { Client }, refreshGlobalEmoteCaches: async () => {} });
  const connector = createTwitchConnector(["one"]);
  await connector.start();
  t.mock.timers.tick(10000);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(attempts, 2);
  await connector.stop();
});

test("OAuth renewal coalesces concurrent calls and retains an existing refresh token", async () => {
  let account = { clientId: "id", clientSecret: "secret", accessToken: "expired", refreshToken: "refresh", expiresAt: 1 };
  let requests = 0;
  const renew = createOAuthRenewal({ getAccount: () => account, updateAccount: (_, patch) => (account = { ...account, ...patch }), post: async () => { requests++; return { data: { access_token: "new", expires_in: 3600 } }; }, now: () => 1000 });
  await Promise.all([renew("twitch"), renew("twitch")]);
  assert.equal(requests, 1);
  assert.equal(account.accessToken, "new");
  assert.equal(account.refreshToken, "refresh");
  await renew("twitch");
  assert.equal(requests, 1);
});

test("credential storage migrates plaintext and encrypts every secret field", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vr-chat-test-"));
  try {
    const file = path.join(dir, "config.json");
    const safeStorage = { isEncryptionAvailable: () => true, encryptString: (value) => Buffer.from(value), decryptString: (value) => value.toString() };
    const config = { oauth: { twitch: { clientSecret: "my-secret", accessToken: "my-token", refreshToken: "my-refresh" } }, obs: { password: "my-password" }, moderation: { twitchOAuthToken: "my-mod-token" } };
    assert.deepEqual(decodeConfig(config, safeStorage), config);
    writeConfig(file, config, safeStorage);
    const disk = readFileSync(file, "utf8");
    assert.doesNotMatch(disk, /my-secret|my-token|my-refresh|my-password|my-mod-token/);
    assert.deepEqual(decodeConfig(JSON.parse(disk), safeStorage), config);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("VR chat prunes old messages and applies the message limit", () => {
  const now = 1_000_000;
  const messages = [0, now - 1000, now].map((time) => ({ timestamp: new Date(time).toISOString() }));
  assert.equal(pruneMessages(messages, 1, now), true);
  assert.deepEqual(messages, [{ timestamp: new Date(now).toISOString() }]);
});

test("chat and paid messages can be split independently", () => {
  const regular = { platform: "twitch" };
  const paid = { platform: "youtube", support: { kind: "Super Chat", amount: "$5" } };
  for (const chatLayout of ["combined", "columns"]) {
    for (const supportLayout of ["inline", "combined", "columns"]) {
      const options = layoutOptions({ chatLayout, supportLayout, twitchChannels: ["one"], youtubeLiveIds: ["two"] });
      assert.deepEqual(options.activePlatforms, ["twitch", "youtube"]);
      assert.equal(laneFor(regular, options), `chat:${chatLayout === "columns" ? "twitch" : "all"}`);
      const expected = supportLayout === "inline" ? `chat:${chatLayout === "columns" ? "youtube" : "all"}` : `support:${supportLayout === "columns" ? "youtube" : "all"}`;
      assert.equal(laneFor(paid, options), expected);
    }
  }
  assert.equal(settingsChanges({}, { supportLayout: "columns" }).appearance, true);
  assert.equal(settingsChanges({}, { supportLayout: "columns" }).chat, false);
});

test("donations use structured paid metadata and are read-only", () => {
  const event = donationMessage({ author: "Viewer", amount: "$5", message: "Hi", id: "123" });
  assert.equal(event.platform, "other");
  assert.equal(event.platformMessageId, "donation:123");
  assert.equal(event.readOnly, true);
  assert.equal(laneFor(event, layoutOptions({ supportLayout: "columns" })), "support:other");
  assert.equal(donationMessage({ author: "Viewer", amount: "$5", platform: "kick" }).platform, "kick");
  assert.throws(() => donationMessage({ author: "Viewer" }));
});

test("stacked and paged layouts preserve platform routing and bound donation height", () => {
  for (const mode of ["rows", "pages"]) {
    const options = layoutOptions({ chatLayout: mode, supportLayout: mode, supportHeight: 80 });
    assert.equal(options.chatLayout, mode);
    assert.equal(options.supportLayout, mode);
    assert.equal(options.supportHeight, 50);
    assert.equal(laneFor({ platform: "kick" }, options), "chat:kick");
    assert.equal(laneFor({ platform: "youtube", support: { amount: "$5" } }, options), "support:youtube");
  }
  assert.equal(layoutOptions({ supportHeight: 1 }).supportHeight, 15);
  assert.equal(settingsChanges({}, { supportHeight: 20 }).appearance, true);
});

test("Twitch cheer events carry the amount and ordinary chat stays regular", async () => {
  let client;
  const messages = [];
  class Client extends EventEmitter {
    constructor() { super(); client = this; }
    async connect() {}
    async disconnect() {}
  }
  const { createTwitchConnector } = connectors({ tmi: { Client }, refreshGlobalEmoteCaches: async () => {}, buildTwitchMessageParts: () => [], message: (item) => messages.push(item) });
  const connector = createTwitchConnector(["one"]);
  await connector.start();
  client.emit("cheer", "#one", { username: "viewer", bits: "100" }, "Cheer100");
  client.emit("message", "#one", { username: "viewer" }, "Hello", false);
  assert.deepEqual(messages[0].support, { kind: "Bits", amount: "100 Bits" });
  assert.equal(messages[1].support, undefined);
  await connector.stop();
});

test("demo chat generates all three platforms and paid samples without network connections", () => {
  const messages = [];
  let clears = 0;
  const demo = createDemoChat({ message: (item) => messages.push(item), onStop: () => clears++ });
  demo.start();
  try {
    assert.equal(demo.active, true);
    assert.deepEqual([...new Set(messages.map((item) => item.platform))], ["twitch", "youtube", "kick"]);
    assert.equal(messages.filter((item) => item.support).length, 3);
    assert.ok(messages.every((item) => item.demo && item.readOnly));
    demo.start();
    assert.equal(messages.length, 6);
  } finally { demo.stop(); }
  assert.equal(demo.active, false);
  assert.equal(clears, 1);
});
