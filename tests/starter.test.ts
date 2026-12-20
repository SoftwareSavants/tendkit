import { afterEach, describe, expect, it, vi } from "vitest";

// The starter's development sign-in: everyone is let in under `next dev`, nobody anywhere else.
async function load(nodeEnv: string) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", nodeEnv);
  const auth = await import("../registry/starter/lib/support/auth");
  const { directory } = await import("../registry/starter/lib/support/directory");
  return { ...auth, directory };
}

const request = new Request("http://localhost:3000/api/support/agent/session", { method: "POST" });

describe("starter sign-in", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("signs in the development agent and customer under next dev", async () => {
    const { agent, customer, directory } = await load("development");
    const signedIn = await agent(request);
    expect(signedIn).not.toBeNull();
    expect((await directory.listAgents()).map((a) => a.id)).toEqual([signedIn!.id]);
    const who = await customer(request);
    expect(who).toMatchObject({ email: "priya@acme.test" });
    expect(await directory.identify({ kind: "email", value: "priya@acme.test" })).toMatchObject({ customerId: who!.customerId, userId: who!.userId });
  });

  it.each(["production", "test"])("lets nobody in under NODE_ENV=%s, and says why once", async (nodeEnv) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { agent, customer, directory } = await load(nodeEnv);
    expect(await agent(request)).toBeNull();
    expect(await customer(request)).toBeNull();
    expect(await directory.listAgents()).toEqual([]);
    expect(await directory.identify({ kind: "email", value: "priya@acme.test" })).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("/docs/directory");
  });
});
