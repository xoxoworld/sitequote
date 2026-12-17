import { describe, expect, it } from "vitest";
import { MAX_EDGE_PX, fitWithin } from "./shrink-photo";

describe("fitWithin", () => {
  it.each([
    [4000, 3000, 2560, 1920],
    [3000, 4000, 1920, 2560],
    [800, 600, 800, 600],
    [10000, 1, 2560, 1],
  ])("%i×%i becomes %i×%i", (w, h, width, height) => {
    expect(fitWithin(w, h, MAX_EDGE_PX)).toEqual({ width, height });
  });
});
