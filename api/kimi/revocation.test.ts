import { describe, expect, it } from "vitest";
import { sessionIsCurrent } from "./revocation";

describe("session revocation", () => {
  it("accepts a token issued for the current generation", () => {
    expect(sessionIsCurrent({ tokenGeneration: 3, userGeneration: 3 })).toBe(true);
  });

  it("rejects a token issued before the last logout", () => {
    expect(sessionIsCurrent({ tokenGeneration: 2, userGeneration: 3 })).toBe(false);
  });

  it("rejects a token with no generation, so year-long pre-fix tokens die", () => {
    expect(sessionIsCurrent({ tokenGeneration: undefined, userGeneration: 1 })).toBe(false);
  });

  it("rejects nonsense rather than guessing", () => {
    expect(sessionIsCurrent({ tokenGeneration: 1.5, userGeneration: 1 })).toBe(false);
    expect(sessionIsCurrent({ tokenGeneration: Number.NaN, userGeneration: 1 })).toBe(false);
    expect(sessionIsCurrent({ tokenGeneration: 1, userGeneration: 0 })).toBe(false);
  });
});
