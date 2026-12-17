import type { Command } from "commander";
import pc from "picocolors";
import type { MediaJob } from "@curvet/sdk";
import { formatCost } from "../output.js";

/**
 * Read the flag only when it actually came from the command line. Commander
 * gives a `--no-x` option the value true when omitted, so the value alone would
 * mask CURVET_NO_COST and the stored setting.
 */
export function costFlagFrom(cmd: Command): boolean | undefined {
  return cmd.getOptionValueSource("cost") === "cli"
    ? (cmd.opts().cost as boolean)
    : undefined;
}

/**
 * The API reports a job's ETA as an absolute ISO timestamp. A countdown is what
 * a progress line actually wants, so convert when it parses and pass anything
 * else through untouched.
 */
export function formatEta(eta?: string): string | undefined {
  if (!eta) return undefined;
  const ts = Date.parse(eta);
  if (Number.isNaN(ts)) return `eta ${eta}`;
  return `eta ${Math.max(0, Math.round((ts - Date.now()) / 1000))}s`;
}

/** How long a non-TTY stdin may stay silent before we stop waiting for it. */
export const STDIN_WAIT_WITH_ARGS_MS = 500;
export const STDIN_WAIT_ALONE_MS = 5000;

export interface StdinSource {
  stream: NodeJS.ReadableStream & { destroy?: () => void; isTTY?: boolean };
  isTTY?: boolean;
}

/**
 * Read a stream to EOF — but give up if it produces neither a byte nor EOF
 * within `firstByteMs`. Resolves null on that timeout.
 *
 * The timeout only covers the *first* byte: a producer that has started
 * writing (`slow-cmd | curvet chat`) is read to the end however long it takes.
 * It exists for the caller whose stdin is a pipe nobody writes to or closes —
 * a background subprocess, a cron job, a CI step — where reading to EOF
 * would block forever.
 */
export function readStream(
  stream: StdinSource["stream"],
  firstByteMs?: number,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let timer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
    };
    const onData = (chunk: Buffer | string) => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    };
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    stream.on("data", onData);
    stream.once("end", onEnd);
    stream.once("error", onError);
    if (firstByteMs !== undefined) {
      timer = setTimeout(() => {
        cleanup();
        // Stop reading so the open pipe no longer keeps the process alive.
        stream.pause();
        stream.destroy?.();
        resolve(null);
      }, firstByteMs);
    }
  });
}

function envWaitMs(): number | undefined {
  const raw = process.env.CURVET_STDIN_TIMEOUT_MS;
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Combine the positional prompt with piped stdin, erroring when both are empty.
 *
 * - A lone `-` among the words means "read stdin": it is read to EOF with no
 *   timeout, as `cat -` would.
 * - A TTY stdin is never read.
 * - Any other stdin is read only if it has something to say: when it stays
 *   silent (no byte and no EOF) for 500 ms — 5 s when there is no prompt
 *   argument — it is ignored. `CURVET_STDIN_TIMEOUT_MS` overrides both.
 */
export async function readPrompt(
  words: string[],
  source: StdinSource = { stream: process.stdin, isTTY: process.stdin.isTTY },
): Promise<string> {
  const explicit = words.includes("-");
  const fromArgs = words
    .filter((w) => w !== "-")
    .join(" ")
    .trim();

  let piped = "";
  if (explicit) {
    piped = (await readStream(source.stream)) ?? "";
  } else if (!source.isTTY) {
    const wait = envWaitMs() ?? (fromArgs ? STDIN_WAIT_WITH_ARGS_MS : STDIN_WAIT_ALONE_MS);
    const read = await readStream(source.stream, wait);
    if (read === null && !fromArgs) {
      console.error(
        `${pc.red("✘")} No prompt, and stdin sent nothing for ${wait}ms. ` +
          "Pass the prompt as an argument, or `-` to wait for stdin.",
      );
      process.exit(1);
    }
    piped = read ?? "";
  }
  piped = piped.trim();

  const prompt = [fromArgs, piped].filter(Boolean).join("\n\n");
  if (!prompt) {
    console.error(`${pc.red("✘")} No prompt. Pass one as an argument or pipe text in.`);
    process.exit(1);
  }
  return prompt;
}

/** Print the cost line for a finished media job, when the job reported usage. */
export function writeMediaCost(job: MediaJob, model: string): void {
  const usage = job.usage as (typeof job.usage & { billing?: "metered" | "flat" }) | undefined;
  if (!usage) return;
  process.stderr.write(
    pc.dim(
      formatCost({
        model: (job.metadata?.model as string) ?? model,
        credits: usage.credits,
        billing: usage.billing,
        remainingBalance: usage.remainingBalance,
      }),
    ) + "\n",
  );
}
