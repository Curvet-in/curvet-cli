import { describe, expect, it } from "vitest";
import { formatEta } from "../src/commands/shared.js";
import { formatUsd, formatLatency } from "../src/commands/analytics.js";

describe("formatEta", () => {
  it("turns an absolute ISO timestamp into a countdown", () => {
    const eta = new Date(Date.now() + 30_000).toISOString();
    expect(formatEta(eta)).toMatch(/^eta (29|30|31)s$/);
  });

  it("clamps a past timestamp to zero rather than going negative", () => {
    expect(formatEta(new Date(Date.now() - 60_000).toISOString())).toBe("eta 0s");
  });

  it("passes an unparseable value through untouched", () => {
    expect(formatEta("soon")).toBe("eta soon");
  });

  it("returns undefined when there is no eta", () => {
    expect(formatEta(undefined)).toBeUndefined();
  });
});

describe("analytics formatting", () => {
  it("keeps sub-cent costs legible instead of rounding them to zero", () => {
    expect(formatUsd(0.0033)).toBe("$0.0033");
    expect(formatUsd(4.8616)).toBe("$4.86");
    expect(formatUsd(0)).toBe("$0");
  });

  it("scales latency between milliseconds and seconds", () => {
    expect(formatLatency(645)).toBe("645ms");
    expect(formatLatency(6436.175)).toBe("6.4s");
    expect(formatLatency(null)).toBe("—");
    expect(formatLatency(undefined)).toBe("—");
  });
});

describe("readPrompt stdin handling", async () => {
  const { PassThrough } = await import("node:stream");
  const { readPrompt, readStream } = await import("../src/commands/shared.js");

  it("does not hang on a non-TTY stdin that never writes or closes", async () => {
    const stream = new PassThrough();
    const started = Date.now();
    const prompt = await readPrompt(["say", "hi"], { stream, isTTY: false });
    expect(prompt).toBe("say hi");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(stream.destroyed).toBe(true);
  });

  it("still combines piped text with the argument", async () => {
    const stream = new PassThrough();
    setTimeout(() => stream.end("piped body\n"), 10);
    expect(await readPrompt(["summarize"], { stream, isTTY: false })).toBe("summarize\n\npiped body");
  });

  it("reads a slow producer to the end once it has started writing", async () => {
    const stream = new PassThrough();
    setTimeout(() => stream.write("part one "), 10);
    setTimeout(() => stream.end("part two"), 800); // past the 500ms first-byte wait
    expect(await readPrompt(["x"], { stream, isTTY: false })).toBe("x\n\npart one part two");
  });

  it("treats `-` as an explicit request to wait for stdin", async () => {
    const stream = new PassThrough();
    setTimeout(() => stream.end("late"), 700);
    expect(await readPrompt(["-"], { stream, isTTY: true })).toBe("late");
  });

  it("never reads a TTY", async () => {
    const stream = new PassThrough();
    stream.end("should be ignored");
    expect(await readPrompt(["hello"], { stream, isTTY: true })).toBe("hello");
  });

  it("readStream resolves null when nothing arrives in time", async () => {
    expect(await readStream(new PassThrough(), 20)).toBeNull();
  });
});
