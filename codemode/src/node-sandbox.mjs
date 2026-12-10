/**
 * Sandbox thread for NodeExecutor — Code Mode variant 2, no Cloudflare Worker.
 *
 * One thread runs exactly one `execute()` call and then exits. Model-written code
 * runs in a `node:vm` context created with
 * `codeGeneration: { strings: false, wasm: false }`, so `eval` and the `Function`
 * constructor cannot compile anything.
 *
 * The only capability the sandbox gets is a frozen namespace per provider whose
 * methods post a JSON message to the parent thread. No host-realm function object
 * is ever visible to model code: the transport functions are captured by the
 * prelude and deleted from the global object before model code runs, and the
 * namespace methods are created inside the context. That matters because a leaked
 * host function would let model code reach the host realm through
 * `fn.constructor("return process")()`.
 *
 * Timeouts are enforced by the parent thread, which terminates this worker. A
 * synchronous loop cannot be interrupted from inside the thread that runs it.
 */
import { parentPort } from "node:worker_threads";
import vm from "node:vm";

const MAX_LOG_ENTRIES = 200;
const MAX_LOG_CHARS = 2_000;
const MAX_CALL_BYTES = 512 * 1024;

let currentContext = null;
let finished = false;
let runStarted = false;
/** set once the current run created its context; delivers host results into it */
let deliver = null;

function jsonOf(value) {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? "null" : json;
  } catch {
    return null;
  }
}

function oneLine(value) {
  const text = typeof value === "string" ? value : jsonOf(value) ?? String(value);
  return text.length > MAX_LOG_CHARS ? `${text.slice(0, MAX_LOG_CHARS)}…` : text;
}

function finish(message) {
  if (finished) return;
  finished = true;
  parentPort.postMessage(message);
}

/**
 * Prelude, evaluated inside the sandbox context before model code. It captures
 * the transport function and deletes it from the global object, so model code
 * cannot walk back to the host through it.
 */
function preludeSource(providerNames) {
  return [
    "(() => {",
    "  const dispatch = globalThis.__dispatch;",
    "  const deliver = globalThis.__deliver;",
    "  delete globalThis.__dispatch;",
    "  const pending = new Map();",
    "  let nextId = 1;",
    "  globalThis.__callHost = (provider, tool, argsJson) => new Promise((resolve) => {",
    "    const id = nextId++;",
    "    pending.set(id, resolve);",
    "    dispatch(id, provider, tool, argsJson);",
    "  });",
    "  Object.defineProperty(globalThis, '__deliverResult', {",
    "    value: (id, payload) => {",
    "      const settle = pending.get(id);",
    "      if (settle) { pending.delete(id); settle(payload); }",
    "    },",
    "    enumerable: false,",
    "  });",
    "  const namespace = (name) => new Proxy(Object.freeze({}), {",
    "    get(_target, tool) {",
    "      if (typeof tool !== 'string') return undefined;",
    "      return async (...args) => {",
    "        const res = await globalThis.__callHost(name, tool, JSON.stringify(args));",
    "        if (res && res.error) throw new Error(String(res.error));",
    "        return res ? res.result : undefined;",
    "      };",
    "    },",
    "  });",
    `  for (const name of ${JSON.stringify(providerNames)}) globalThis[name] = namespace(name);`,
    "  globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value === undefined ? null : value));",
    "  globalThis.__logs = [];",
    "  const push = (prefix, args) => {",
    `    if (globalThis.__logs.length >= ${MAX_LOG_ENTRIES}) return;`,
    "    const text = args.map((a) => { try { return typeof a === 'string' ? a : JSON.stringify(a) ?? String(a); } catch { return String(a); } }).join(' ');",
    `    globalThis.__logs.push(prefix + (text.length > ${MAX_LOG_CHARS} ? text.slice(0, ${MAX_LOG_CHARS}) + '…' : text));`,
    "  };",
    "  globalThis.console = {",
    "    log: (...a) => push('', a), info: (...a) => push('', a), debug: (...a) => push('', a),",
    "    warn: (...a) => push('[warn] ', a), error: (...a) => push('[error] ', a),",
    "  };",
    "})();",
  ].join("\n");
}

function readLogs() {
  if (!currentContext) return [];
  try {
    const json = vm.runInContext("JSON.stringify(globalThis.__logs || [])", currentContext);
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_LOG_ENTRIES).map(String) : [];
  } catch {
    return [];
  }
}

async function run({ factorySource, providerNames, maxResultBytes }) {
  let context = null;
  // Delivery into the sandbox goes through a function defined in this worker's
  // own module scope, never through the context object — so model code has no
  // host function to read `.constructor` from.
  const deliverToSandbox = (id, payload) => {
    if (!context) return;
    try {
      const data = JSON.stringify(payload ?? null) ?? "null";
      vm.runInContext(
        `globalThis.__deliverResult(${JSON.stringify(id)}, ${data})`,
        context,
        { displayErrors: false },
      );
    } catch {
      // a call settled after teardown is not worth reporting
    }
  };

  context = vm.createContext(
    {
      __dispatch: (id, provider, tool, argsJson) => {
        parentPort.postMessage({ type: "call", id, provider, tool, argsJson });
      },
    },
    { name: "codemode-sandbox", codeGeneration: { strings: false, wasm: false } },
  );
  currentContext = context;
  deliver = deliverToSandbox;

  try {
    vm.runInContext(preludeSource(providerNames), context, { displayErrors: false });
  } catch (error) {
    finish({ type: "done", ok: false, error: `Sandbox setup failed: ${oneLine(error?.message ?? error)}`, logs: [] });
    return;
  }

  let factory;
  try {
    factory = vm.runInContext(`(${factorySource})`, context, { displayErrors: false });
  } catch (error) {
    finish({ type: "done", ok: false, error: `Syntax error in submitted code: ${oneLine(error?.message ?? error)}`, logs: readLogs() });
    return;
  }

  try {
    const value = await factory();
    if (finished) return;
    const json = jsonOf(value);
    if (json === null) {
      finish({ type: "done", ok: false, error: "Result could not be serialised (cycles or BigInt); return plain data.", logs: readLogs() });
      return;
    }
    if (json.length > maxResultBytes) {
      finish({
        type: "done",
        ok: false,
        error: `Result is ${json.length} bytes, over the ${maxResultBytes}-byte limit; project the fields you need.`,
        logs: readLogs(),
      });
      return;
    }
    finish({ type: "done", ok: true, json, logs: readLogs() });
  } catch (error) {
    if (finished) return;
    finish({ type: "done", ok: false, error: oneLine(error?.message ?? error), logs: readLogs() });
  }
}

parentPort.on("message", (message) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "callResult") {
    if (deliver) deliver(message.id, { result: message.result, error: message.error });
    return;
  }

  if (message.type === "run" && !runStarted) {
    runStarted = true;
    const maxResultBytes = Number.isFinite(message.maxResultBytes) ? message.maxResultBytes : MAX_CALL_BYTES;
    run({ ...message, maxResultBytes }).catch((error) => {
      finish({ type: "done", ok: false, error: oneLine(error?.message ?? error), logs: readLogs() });
    });
  }
});
