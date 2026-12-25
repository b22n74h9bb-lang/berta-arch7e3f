/**
 * Behaviour tests for NodeExecutor. Run with plain Node, no bundler:
 *
 *   node --test codemode/tests/node-executor.test.ts
 *
 * Every test here executes code through the real worker + vm path — nothing is
 * mocked, because the thing under test is the boundary itself.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { NodeExecutor, toFactorySource } from "../src/node-executor.ts";

const provider = {
  name: "codemode",
  fns: {
    echo: async (...args: unknown[]) => ({ args }),
    fail: async () => {
      throw new Error("host says no");
    },
    big: async () => ({ blob: "x".repeat(4000) }),
  },
};

test("runs an async arrow function that calls a host tool", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute(
    `async () => {
       const r = await codemode.echo({ id: 7 }, "two");
       return { seen: r.args, total: r.args.length };
     }`,
    [provider],
  );
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(out.result, { seen: [{ id: 7 }, "two"], total: 2 });
});

test("accepts a bare function body ending in return", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute(
    `const r = await codemode.echo(1);
     return r.args[0] + 1;`,
    [{ name: "codemode", fns: provider.fns }],
  );
  assert.equal(out.error, undefined, out.error);
  assert.equal(out.result, 2);
});

test("collects console output and returns it with the result", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute(
    `async () => {
       console.log("hello", { a: 1 });
       console.warn("careful");
       return 1;
     }`,
    [],
  );
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(out.logs, ['hello {"a":1}', "[warn] careful"]);
});

test("a host tool that throws becomes an error result, not a thrown executor", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute("async () => await codemode.fail()", [provider]);
  assert.match(String(out.error), /host says no/);
  assert.equal(out.result, undefined);
});

test("an unknown tool is refused by name", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute("async () => await codemode.nope()", [provider]);
  assert.match(String(out.error), /codemode\.nope.*not available/);
});

test("the sandbox has no fetch, no process and no Function constructor", async () => {
  const executor = new NodeExecutor();
  const probe = await executor.execute(
    `async () => ({
       fetchType: typeof fetch,
       processType: typeof process,
       requireType: typeof require,
       functionCompiles: (() => { try { Function("return 1"); return true; } catch { return false; } })(),
     })`,
    [],
  );
  assert.equal(probe.error, undefined, probe.error);
  assert.deepEqual(probe.result, {
    fetchType: "undefined",
    processType: "undefined",
    requireType: "undefined",
    functionCompiles: false,
  });
});

test("model code cannot reach the host realm through a provider method", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute(
    `async () => {
       const fn = codemode.echo;
       try {
         const compiled = fn.constructor("return typeof process");
         return { path: "compiled", value: compiled() };
       } catch (error) {
         return { path: "refused", message: String(error && error.message) };
       }
     }`,
    [provider],
  );
  assert.equal(out.error, undefined, out.error);
  const result = out.result as { path: string; value?: string };
  // A host-realm function would say "object" for process. Either compiling from
  // a string is refused, or it compiles inside the sandbox, where process is
  // undefined. Both prove the provider methods are sandbox-realm functions.
  if (result.path === "compiled") assert.notEqual(result.value, "object");
  else assert.equal(result.path, "refused");
});

test("a synchronous infinite loop is stopped by the timeout", async () => {
  const executor = new NodeExecutor({ timeoutMs: 300 });
  const started = Date.now();
  const out = await executor.execute("async () => { while (true) {} }", []);
  const elapsed = Date.now() - started;
  assert.match(String(out.error), /timed out/i);
  assert.ok(elapsed < 5000, `took ${elapsed} ms`);
});

test("a promise that never settles is stopped by the timeout", async () => {
  const executor = new NodeExecutor({ timeoutMs: 300 });
  const out = await executor.execute("async () => { await new Promise(() => {}); return 1; }", []);
  assert.match(String(out.error), /timed out/i);
});

test("the timeout covers a slow host tool", async () => {
  const executor = new NodeExecutor({ timeoutMs: 300 });
  const out = await executor.execute("async () => await slow.wait()", [
    { name: "slow", fns: { wait: () => new Promise((resolve) => setTimeout(() => resolve("late"), 2000)) } },
  ]);
  assert.match(String(out.error), /timed out/i);
});

test("a result over the limit is refused with its size", async () => {
  const executor = new NodeExecutor({ maxResultBytes: 500 });
  const out = await executor.execute("async () => await codemode.big()", [provider]);
  assert.match(String(out.error), /over the 500-byte limit/);
});

test("reserved and duplicate provider names are refused before anything runs", async () => {
  const executor = new NodeExecutor();
  const reserved = await executor.execute("async () => 1", [{ name: "console", fns: {} }]);
  assert.match(String(reserved.error), /reserved/);

  const duplicate = await executor.execute("async () => 1", [
    { name: "dup", fns: {} },
    { name: "dup", fns: {} },
  ]);
  assert.match(String(duplicate.error), /Duplicate/);

  const invalid = await executor.execute("async () => 1", [{ name: "not-an-identifier", fns: {} }]);
  assert.match(String(invalid.error), /not a valid JavaScript identifier/);
});

test("a syntax error is reported against the submitted code", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute("async () => { this is not javascript }", []);
  assert.match(String(out.error), /Syntax|Unexpected|Invalid/i);
});

test("a cyclic result is refused rather than thrown", async () => {
  const executor = new NodeExecutor();
  const out = await executor.execute("async () => { const a = {}; a.self = a; return a; }", []);
  assert.match(String(out.error), /serialised/);
});

test("fenced code blocks are unwrapped", () => {
  const source = toFactorySource("```js\nasync () => 1\n```");
  assert.doesNotMatch(source, /```/);
  assert.match(source, /async \(\) => 1/);
});
