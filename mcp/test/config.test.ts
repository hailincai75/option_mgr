import { describe, expect, it } from "vitest";
import { canonicalDecimal } from "../src/tools.js";
import { resolveApiUrl } from "../src/config.js";

describe("resolveApiUrl", () => {
  it("defaults to http://localhost:8080", () => {
    expect(resolveApiUrl(undefined)).toEqual({ ok: true, baseUrl: "http://localhost:8080" });
    expect(resolveApiUrl("  ")).toEqual({ ok: true, baseUrl: "http://localhost:8080" });
  });

  it.each(["http://localhost:18080", "http://127.0.0.1:18080/", "http://LOCALHOST:9000", "https://localhost:8443"])(
    "accepts %s",
    (value) => {
      expect(resolveApiUrl(value).ok).toBe(true);
    },
  );

  it.each([
    "https://example.com",
    "http://192.168.1.5:8080",
    "http://localhost.example.com:8080",
    "http://127.0.0.1.nip.io:8080",
    "http://[::1]:8080",
    "ftp://localhost:8080",
    "http://user:pw@localhost:8080",
    "http://localhost:8080/api",
    "not a url",
  ])("rejects %s", (value) => {
    const result = resolveApiUrl(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("OPTIONMGR_API_URL");
  });
});

describe("canonicalDecimal", () => {
  it.each([
    ["120.35", "120.35"],
    ["120.30", "120.3"],
    ["120.3", "120.3"],
    ["120.00", "120"],
    ["0120", "120"],
    ["+5", "5"],
    ["0.50", "0.5"],
  ])("%s -> %s", (input, expected) => {
    expect(canonicalDecimal(input)).toBe(expected);
  });

  it.each(["abc", "-1", "1e3", ""])("%s is not compared", (input) => {
    expect(canonicalDecimal(input)).toBeNull();
  });
});
