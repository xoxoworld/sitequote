import { describe, expect, it } from "vitest";
import { apiUrl } from "./server-env";

describe("apiUrl", () => {
  it("throws when API_URL is missing", () => {
    expect(() => apiUrl({})).toThrow("API_URL is not set");
  });

  it("returns API_URL without a trailing slash", () => {
    expect(apiUrl({ API_URL: "http://localhost:4000/" })).toBe("http://localhost:4000");
  });
});
