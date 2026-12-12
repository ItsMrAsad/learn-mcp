import { describe, expect, it } from "vitest";
import { checkClientMetadataUrl } from "../src/cimd-fetch";

describe("R9: a client metadata URL must be a plain public HTTPS address", () => {
  it("accepts a plain https address on a host name", () => {
    expect(checkClientMetadataUrl("https://client.example.com/metadata.json").hostname).toBe("client.example.com");
  });

  it.each([
    ["plain http", "http://client.example.com/metadata.json"],
    ["a user name and password", "https://user:secret@client.example.com/metadata.json"],
    ["a custom port", "https://client.example.com:8443/metadata.json"],
    ["an IPv4 address", "https://203.0.113.5/metadata.json"],
    ["an IPv6 address", "https://[2001:db8::1]/metadata.json"],
    ["localhost", "https://localhost/metadata.json"],
    ["a .internal name", "https://billing.internal/metadata.json"],
    ["a .local name", "https://printer.local/metadata.json"],
  ])("refuses %s", (_label, url) => {
    expect(() => checkClientMetadataUrl(url)).toThrow(TypeError);
  });

  it("refuses an over-long URL", () => {
    expect(() => checkClientMetadataUrl(`https://client.example.com/${"a".repeat(2100)}`)).toThrow(/too long/);
  });
});
