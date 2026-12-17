import { describe, expect, it } from "vitest";
import { apiPublicUrl, apiUrl, demoEnabled } from "./server-env";

describe("apiUrl", () => {
  it("throws when API_URL is missing", () => {
    expect(() => apiUrl({})).toThrow("API_URL is not set");
  });

  it("returns API_URL without a trailing slash", () => {
    expect(apiUrl({ API_URL: "http://localhost:4000/" })).toBe(
      "http://localhost:4000",
    );
  });
});

describe("apiPublicUrl", () => {
  it("is API_PUBLIC_URL when set, without a trailing slash", () => {
    expect(
      apiPublicUrl({
        API_URL: "http://api:4000",
        API_PUBLIC_URL: "https://api.example.com/",
      }),
    ).toBe("https://api.example.com");
  });

  it("falls back to API_URL", () => {
    expect(apiPublicUrl({ API_URL: "http://localhost:4000/" })).toBe(
      "http://localhost:4000",
    );
  });
});

describe("demoEnabled", () => {
  it("is on only for true", () => {
    expect(demoEnabled({ DEMO_ENABLED: "true" })).toBe(true);
    expect(demoEnabled({ DEMO_ENABLED: "false" })).toBe(false);
    expect(demoEnabled({})).toBe(false);
  });
});

describe("values pasted into a dashboard", () => {
  it("lose the spaces around them", () => {
    const env = {
      API_URL: " http://api:4000/ ",
      API_PUBLIC_URL: " https://api.example.com",
      DEMO_ENABLED: "true ",
    };
    expect(apiUrl(env)).toBe("http://api:4000");
    expect(apiPublicUrl(env)).toBe("https://api.example.com");
    expect(demoEnabled(env)).toBe(true);
  });
});
