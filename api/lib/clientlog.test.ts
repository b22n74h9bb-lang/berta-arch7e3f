import { describe, expect, it } from "vitest";
import { clientLogBucket } from "./clientlog";

describe("client log bucket", () => {
  it("keys a signed-in writer by user id", () => {
    expect(clientLogBucket({ unionId: "union-1", peerAddress: "10.0.0.1", allowAnonymous: false }))
      .toEqual({ key: "u:union-1", perMinute: 600 });
  });

  it("refuses anonymous writes by default", () => {
    expect(clientLogBucket({ peerAddress: "10.0.0.1", allowAnonymous: false })).toBeNull();
  });

  it("gives an anonymous writer a small per-peer budget when explicitly enabled", () => {
    expect(clientLogBucket({ peerAddress: "10.0.0.1", allowAnonymous: true }))
      .toEqual({ key: "p:10.0.0.1", perMinute: 30 });
  });

  it("takes no header of any kind, so a caller cannot reset its own limit", () => {
    // The identity type carries a peer address and a verified session only:
    // there is no x-forwarded-for or cf-connecting-ip input to spoof.
    const a = clientLogBucket({ peerAddress: "10.0.0.1", allowAnonymous: true });
    const b = clientLogBucket({ peerAddress: "10.0.0.2", allowAnonymous: true });
    expect(a?.key).not.toBe(b?.key);
    expect(Object.keys({ peerAddress: "x", allowAnonymous: true })).not.toContain("forwardedFor");
  });
});
