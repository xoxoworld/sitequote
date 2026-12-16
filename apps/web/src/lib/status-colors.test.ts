import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QUOTE_STATUSES } from "@sitequote/shared";
import { describe, expect, it } from "vitest";

describe("status colors", () => {
  it("every status has a color", () => {
    const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
    for (const status of QUOTE_STATUSES)
      expect(css).toMatch(new RegExp(`--status-${status}:\\s*#[0-9a-f]{6};`));
  });
});
