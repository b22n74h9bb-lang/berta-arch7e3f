import { describe, expect, it } from "vitest";
import { userSignInWrite } from "./users";

describe("userSignInWrite", () => {
  it("lets a stored role survive re-login by omitting role from the update set", () => {
    const { values, updateSet } = userSignInWrite(
      {
        unionId: "github:42",
        name: "Ada",
        role: "user",
        lastSignInAt: new Date("2026-01-01"),
      },
      false,
    );
    expect(values.role).toBe("user");
    expect(updateSet.role).toBeUndefined();
    expect("role" in updateSet).toBe(false);
  });

  it("promotes a verified owner to admin on insert and update", () => {
    const { values, updateSet } = userSignInWrite(
      { unionId: "github:7", name: "Ada", lastSignInAt: new Date("2026-01-01") },
      true,
    );
    expect(values.role).toBe("admin");
    expect(updateSet.role).toBe("admin");
  });
});
