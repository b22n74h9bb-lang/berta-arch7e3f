/**
 * NodeExecutor — the Code Mode sandbox for a host without Cloudflare Workers.
 *
 * Contract: the same shape the `@cloudflare/codemode` executors implement —
 * `execute(code, providers)` returns `{ result, error?, logs? }` and never throws.
 * Drop-in for `DynamicWorkerExecutor` in `server.ts` when the Code Mode sandbox
 * needs no Workers Paid plan (Cloudflare's `DynamicWorkerExecutor` needs a Worker
 * Loader binding, which is paid-only).
 *
 * How it isolates: one `node:worker_threads` worker per call, model code inside a
 * `node:vm` context with `codeGeneration: { strings: false, wasm: false }`, and
 * the only capability handed in is a frozen namespace whose methods post JSON to
 * this thread. See ./node-sandbox.mjs for the boundary itself.
 *
 * Two honest limits, stated rather than papered over:
 *   - `node:vm` is hardening, not a VM boundary. It holds only as long as no host
 *     function object reaches the sandbox; the sandbox module is written so none
 *     does. A Worker isolate (variant 1) is the stronger boundary, and this exists
 *     because that one costs $5/month (owner's choice, 30 Nov).
 *   - the thread is killed on timeout, so a run can leave OS resources behind
 *     only for as long as it takes to terminate the thread (~ms).
 */
import vm from "node:vm";
import { Worker } from "node:worker_threads";

export interface ExecuteResult {
  result: unknown;
  error?: string;
  logs?: string[];
}

/** A namespace of host tools, exposed to sandbox code as `name.tool(...)`. */
export interface ResolvedProvider {
  name: string;
  fns: Record<string, (...args: unknown[]) => Promise<unknown>>;
  prelude?: string;
}

export interface ExecuteOptions {
  /** Connectors are a Workers RPC feature; accepted and ignored on this runtime. */
  connectors?: unknown[];
}

export interface NodeExecutorOptions {
  /** Wall-clock limit for one run, including tool calls. Default 30000 ms. */
  timeoutMs?: number;
  /** Largest JSON result returned to the caller. Default 256 KiB. */
  maxResultBytes?: number;
  /** Largest JSON argument or tool result crossing the sandbox boundary. Default 512 KiB. */
  maxCallBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RESULT_BYTES = 256 * 1024;
const DEFAULT_MAX_CALL_BYTES = 512 * 1024;
const IDENTIFIER = /^[a-zA-Z_$][A-Za-z0-9_$]*$/;

/** Names the sandbox itself owns; a provider may not shadow them. */
const RESERVED_NAMES = new Set([
  "__dispatch",
  "__deliverResult",
  "__callHost",
  "__logs",
  "console",
  "globalThis",
  "structuredClone",
]);

export class NodeExecutor {
  #timeoutMs: number;
  #maxResultBytes: number;
  #maxCallBytes: number;

  constructor(options: NodeExecutorOptions = {}) {
    this.#timeoutMs = positive(options.timeoutMs, DEFAULT_TIMEOUT_MS);
    this.#maxResultBytes = positive(options.maxResultBytes, DEFAULT_MAX_RESULT_BYTES);
    this.#maxCallBytes = positive(options.maxCallBytes, DEFAULT_MAX_CALL_BYTES);
  }

  /**
   * Run model-written code. Never throws: every failure comes back as `error`,
   * which is what the MCP tool wrapper turns into an `isError` result.
   */
  async execute(
    code: string,
    providersOrFns: ResolvedProvider[] | Record<string, (...args: unknown[]) => Promise<unknown>>,
    options?: ExecuteOptions,
  ): Promise<ExecuteResult> {
    void options;
    const providers = Array.isArray(providersOrFns)
      ? providersOrFns
      : [{ name: "codemode", fns: providersOrFns }];

    const problem = validateProviders(providers);
    if (problem) return { result: undefined, error: problem };

    let factorySource: string;
    try {
      factorySource = toFactorySource(code);
    } catch (error) {
      return { result: undefined, error: `Could not compile the submitted code: ${messageOf(error)}` };
    }

    const fns = new Map<string, Record<string, (...args: unknown[]) => Promise<unknown>>>();
    for (const provider of providers) fns.set(provider.name, provider.fns);

    return await this.#runThread(factorySource, providers.map((provider) => provider.name), fns);
  }

  #runThread(
    factorySource: string,
    providerNames: string[],
    fns: Map<string, Record<string, (...args: unknown[]) => Promise<unknown>>>,
  ): Promise<ExecuteResult> {
    return new Promise<ExecuteResult>((resolve) => {
      let settled = false;
      let closed = false;
      const logs: string[] = [];
      const settle = (result: ExecuteResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        closed = true;
        void worker.terminate().catch(() => undefined);
        resolve({ ...result, logs: result.logs ?? logs });
      };

      const worker = new Worker(new URL("./node-sandbox.mjs", import.meta.url), {
        name: "codemode-sandbox",
      });

      const timer = setTimeout(() => {
        settle({
          result: undefined,
          error: `Execution timed out after ${this.#timeoutMs} ms`,
          logs,
        });
      }, this.#timeoutMs);
      if (typeof timer === "object" && timer !== null && "unref" in timer) timer.unref();

      const reply = (payload: Record<string, unknown>) => {
        if (closed) return;
        try {
          worker.postMessage(payload);
        } catch {
          // the thread is gone; the run is already settled
        }
      };

      worker.on("message", (message: unknown) => {
        if (settled || !message || typeof message !== "object") return;
        const data = message as Record<string, unknown>;

        if (data.type === "call") {
          void this.#dispatch(data, fns, reply);
          return;
        }

        if (data.type === "done") {
          const runLogs = Array.isArray(data.logs) ? (data.logs as unknown[]).map(String) : logs;
          if (data.ok === true) {
            let value: unknown = undefined;
            if (typeof data.json === "string") {
              try {
                value = JSON.parse(data.json);
              } catch (error) {
                settle({ result: undefined, error: `Sandbox returned unreadable JSON: ${messageOf(error)}`, logs: runLogs });
                return;
              }
            }
            settle({ result: value, logs: runLogs });
          } else {
            settle({ result: undefined, error: typeof data.error === "string" ? data.error : "Execution failed", logs: runLogs });
          }
        }
      });

      worker.on("error", (error) => {
        settle({ result: undefined, error: `Sandbox thread failed: ${messageOf(error)}`, logs });
      });

      worker.on("exit", (code) => {
        if (settled) return;
        settle({
          result: undefined,
          error: code === 0 ? "Sandbox thread exited without a result" : `Sandbox thread exited with code ${code}`,
          logs,
        });
      });

      reply({ type: "run", factorySource, providerNames, maxResultBytes: this.#maxResultBytes });
    });
  }

  async #dispatch(
    data: Record<string, unknown>,
    fns: Map<string, Record<string, (...args: unknown[]) => Promise<unknown>>>,
    reply: (payload: Record<string, unknown>) => void,
  ): Promise<void> {
    const id = data.id;
    const providerName = typeof data.provider === "string" ? data.provider : "";
    const toolName = typeof data.tool === "string" ? data.tool : "";
    const argsJson = typeof data.argsJson === "string" ? data.argsJson : "[]";

    const fail = (error: string) => reply({ type: "callResult", id, error });

    if (argsJson.length > this.#maxCallBytes) {
      fail(`Arguments are ${argsJson.length} bytes, over the ${this.#maxCallBytes}-byte limit`);
      return;
    }

    const provider = fns.get(providerName);
    if (!provider) {
      fail(`Tool namespace "${providerName}" is not available`);
      return;
    }
    const fn = provider[toolName];
    if (typeof fn !== "function") {
      fail(`Tool "${providerName}.${toolName}" is not available`);
      return;
    }

    let args: unknown[];
    try {
      const parsed = JSON.parse(argsJson);
      args = Array.isArray(parsed) ? parsed : [parsed];
    } catch (error) {
      fail(`Could not read arguments: ${messageOf(error)}`);
      return;
    }

    try {
      const result = await fn(...args);
      const json = serialize(result);
      if (json === null) {
        fail(`Tool "${providerName}.${toolName}" returned a value that cannot be serialised`);
        return;
      }
      if (json.length > this.#maxCallBytes) {
        fail(`Tool "${providerName}.${toolName}" returned ${json.length} bytes, over the ${this.#maxCallBytes}-byte limit`);
        return;
      }
      reply({ type: "callResult", id, result: JSON.parse(json) });
    } catch (error) {
      fail(messageOf(error));
    }
  }
}

/**
 * Accept both shapes the Code Mode library uses: an async arrow function, or a
 * function body ending in `return`. The library normalises before calling on the
 * Worker path; callers that hand the raw body straight to this executor get the
 * same treatment here.
 */
export function toFactorySource(code: string): string {
  const source = stripFences(String(code ?? "")).trim();
  if (!source) return "async () => undefined";
  if (isSingleExpression(source)) {
    return [
      "async () => {",
      `  const __value = (${source});`,
      "  return typeof __value === 'function' ? await __value() : __value;",
      "}",
    ].join("\n");
  }
  return `async () => {\n${source}\n}`;
}

function stripFences(code: string): string {
  const match = code.match(/^```(?:js|javascript|typescript|ts|tsx|jsx)?\s*\n([\s\S]*?)```\s*$/);
  return match ? match[1] : code;
}

function isSingleExpression(source: string): boolean {
  try {
    // Compiles, never runs: a body with statements or a top-level `return`
    // fails to parse as a single expression and is wrapped as a body instead.
    new vm.Script(`(${source})`);
    return true;
  } catch {
    return false;
  }
}

function validateProviders(providers: ResolvedProvider[]): string | null {
  const seen = new Set<string>();
  for (const provider of providers) {
    const name = provider?.name;
    if (typeof name !== "string" || !IDENTIFIER.test(name)) {
      return `Provider name "${String(name)}" is not a valid JavaScript identifier`;
    }
    if (RESERVED_NAMES.has(name)) return `Provider name "${name}" is reserved`;
    if (seen.has(name)) return `Duplicate provider name "${name}"`;
    seen.add(name);
    if (!provider.fns || typeof provider.fns !== "object") {
      return `Provider "${name}" has no tools`;
    }
  }
  return null;
}

function serialize(value: unknown): string | null {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? "null" : json;
  } catch {
    return null;
  }
}

function positive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
