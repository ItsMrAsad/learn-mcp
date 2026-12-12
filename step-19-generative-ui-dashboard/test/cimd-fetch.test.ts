import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource } from "../src/cimd-fetch";

const DOC = "https://client.example.com/oauth/client.json";

function respondWith(status: number) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(status === 304 ? null : "{}", { status }));
}

afterEach(() => vi.restoreAllMocks());

describe("fetching a client's metadata document", () => {
  it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
    respondWith(status);
    await expect(fetchClientMetadataResource(DOC)).rejects.toThrow(/redirect/);
  });

  it("lets 304 Not Modified through, so a cached document can be revalidated", async () => {
    respondWith(304);
    const res = await fetchClientMetadataResource(DOC, { headers: { "if-none-match": '"abc"' } });
    expect(res.status).toBe(304);
  });

  it("returns a normal 200 document", async () => {
    respondWith(200);
    expect((await fetchClientMetadataResource(DOC)).status).toBe(200);
  });

  it("never follows redirects itself", async () => {
    const spy = respondWith(200);
    await fetchClientMetadataResource(DOC);
    expect(spy.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("refuses plain HTTP", async () => {
    await expect(fetchClientMetadataResource("http://client.example.com/client.json")).rejects.toThrow(/HTTPS/);
  });
});
