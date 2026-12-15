// `curvet login` saving a key: whether a saved key belongs to another account,
// and the name it gives the key it saves. The end-to-end flow (approve, save,
// re-login) is in darkapp-haven backend/tests/cliLoginContract.test.cjs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyIsForeign, loginKeyName } from "../src/commands/login.js";

const owned = [
  { id: "app1", name: "CLI", appKey: "app_aaaa1111" },
  { id: "app2", name: "server", appKey: "app_bbbb2222" },
];

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe("keyIsForeign", () => {
  it("a legacy app key: foreign unless it is one of the account's own", async () => {
    expect(await keyIsForeign("app_aaaa1111", owned)).toBe(false);
    expect(await keyIsForeign("app_zzzz9999", owned)).toBe(true);
  });

  it("a secret key: asks the API which app it belongs to", async () => {
    answer(200, { models: [], key: { appId: "app2" } });
    expect(await keyIsForeign("sk_curvet_mine", owned)).toBe(false);
    answer(200, { models: [], key: { appId: "elsewhere" } });
    expect(await keyIsForeign("sk_curvet_theirs", owned)).toBe(true);
  });

  it("a secret key the API refuses (revoked, unknown) is not one to keep", async () => {
    answer(401, { error: "Invalid API key" });
    expect(await keyIsForeign("sk_curvet_gone", owned)).toBe(true);
  });

  it("no answer is never 'foreign': an old server, an error, a network blip keep the key", async () => {
    answer(200, { models: [] });
    expect(await keyIsForeign("sk_curvet_x", owned)).toBe(false);
    answer(503, {});
    expect(await keyIsForeign("sk_curvet_x", owned)).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); }));
    expect(await keyIsForeign("sk_curvet_x", owned)).toBe(false);
  });
});

describe("loginKeyName", () => {
  it("names the key for the machine, within the server's 100 characters", () => {
    expect(loginKeyName("srijan-mac")).toBe("cli: srijan-mac");
    expect(loginKeyName("x".repeat(200))).toHaveLength(100);
  });
});
