import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// The commands are exercised end to end with the network edges stubbed: the SDK
// client (what gets submitted) and the catalogue (which model is picked).
const submitted: Record<string, unknown>[] = [];
const fakeJob = {
  jobId: "job_1",
  status: "completed",
  mediaUrl: "https://cdn.test/out.mp4",
  usage: { cost: 0.1, credits: 10 },
  metadata: { model: "wan-3.0" },
  raw: {},
};
const resource = {
  generate: vi.fn(async (p: Record<string, unknown>, _o?: unknown) => (submitted.push(p), fakeJob)),
  submit: vi.fn(async (p: Record<string, unknown>, _o?: unknown) => (submitted.push(p), fakeJob)),
};
const client = {
  video: resource,
  audio: resource,
  threeD: resource,
  image: {
    generate: vi.fn(async (p: Record<string, unknown>) => {
      submitted.push(p);
      return {
        success: true,
        imageUrl: "https://cdn.test/out.png",
        usage: { cost: 0.01, credits: 1 },
        metadata: { model: "edit", latencyMs: 5, requestId: "r" },
      };
    }),
  },
};

vi.mock("../src/client.js", () => ({ makeClient: () => client, requireAppKey: () => {} }));
vi.mock("../src/config.js", async (orig) => ({
  ...(await orig<typeof import("../src/config.js")>()),
  resolveProfile: async () => ({ name: "test", appKey: "k" }),
  loadConfig: async () => ({}),
}));
vi.mock("../src/models.js", () => ({
  catalogueFor: () => ({}),
  pickModel: async (_c: unknown, o: { flag?: string }) => o.flag ?? "default-model",
}));

const { mediaCommands } = await import("../src/commands/media.js");
const { imageCommand } = await import("../src/commands/image.js");

function command(name: string) {
  const cmd = name === "image" ? imageCommand() : mediaCommands().find((c) => c.name() === name)!;
  cmd.exitOverride();
  return cmd;
}

let stderr: string[];
let tmp: string;
beforeEach(async () => {
  submitted.length = 0;
  stderr = [];
  process.env.CURVET_STDIN_TIMEOUT_MS = "0";
  delete process.env.CURVET_NO_COST;
  vi.spyOn(process.stderr, "write").mockImplementation((s: any) => (stderr.push(String(s)), true));
  vi.spyOn(console, "log").mockImplementation(() => {});
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "curvet-media-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.CURVET_STDIN_TIMEOUT_MS;
});

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

describe("curvet video --image / --set", () => {
  it("inlines a local file as a data URI in the `image` field", async () => {
    const file = path.join(tmp, "still.png");
    await fs.writeFile(file, PNG);
    await command("video").parseAsync(["--image", file, "-m", "wan-3.0", "pan", "left"], {
      from: "user",
    });
    expect(submitted[0]).toMatchObject({
      model: "wan-3.0",
      prompt: "pan left",
      image: `data:image/png;base64,${PNG.toString("base64")}`,
    });
  });

  it("passes a URL through untouched", async () => {
    await command("video").parseAsync(["--image", "https://x.test/a.jpg", "go"], { from: "user" });
    expect(submitted[0].image).toBe("https://x.test/a.jpg");
  });

  it("sends repeatable --set settings, typed as JSON where they parse", async () => {
    await command("video").parseAsync(
      ["--set", "seed=42", "--set", "aspectRatio=9:16", "--set", "generateAudio=false", "go"],
      { from: "user" },
    );
    expect(submitted[0]).toMatchObject({ seed: 42, aspectRatio: "9:16", generateAudio: false });
  });

  it("refuses an unreadable image before submitting anything", async () => {
    await expect(
      command("video").parseAsync(["--image", path.join(tmp, "nope.png"), "go"], { from: "user" }),
    ).rejects.toThrow(/no such file/);
    expect(submitted).toHaveLength(0);
  });

  it("omits `image` when none is given", async () => {
    await command("video").parseAsync(["go"], { from: "user" });
    expect(submitted[0]).not.toHaveProperty("image");
  });
});

describe("curvet image --image", () => {
  it("sends the source image for edit models", async () => {
    const file = path.join(tmp, "src.jpg");
    await fs.writeFile(file, PNG);
    await command("image").parseAsync(["--image", file, "make it night"], { from: "user" });
    expect(submitted[0]).toMatchObject({
      prompt: "make it night",
      image: `data:image/jpeg;base64,${PNG.toString("base64")}`,
    });
  });
});

describe("--no-cost on media commands", () => {
  const costLines = () => stderr.filter((s) => s.includes("credits"));

  for (const name of ["video", "audio", "3d"]) {
    it(`${name} prints the cost line by default and hides it with --no-cost`, async () => {
      await command(name).parseAsync(["go"], { from: "user" });
      expect(costLines()).toHaveLength(1);
      stderr.length = 0;
      await command(name).parseAsync(["--no-cost", "go"], { from: "user" });
      expect(costLines()).toHaveLength(0);
    });
  }

  it("honours CURVET_NO_COST", async () => {
    process.env.CURVET_NO_COST = "1";
    await command("video").parseAsync(["go"], { from: "user" });
    expect(costLines()).toHaveLength(0);
  });
});

describe("--idempotency-key", () => {
  it("sends the key as the Idempotency-Key header", async () => {
    resource.generate.mockClear();
    await command("video").parseAsync(["--idempotency-key", "reel-7-video", "go"], { from: "user" });
    expect(resource.generate.mock.calls[0][1]).toMatchObject({
      headers: { "Idempotency-Key": "reel-7-video" },
    });
  });
});
