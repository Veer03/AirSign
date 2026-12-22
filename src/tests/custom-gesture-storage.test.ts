import { describe, expect, it, vi } from "vitest";
import { get, set } from "idb-keyval";
import { loadCustomGestures, saveCustomGestures } from "../lib/storage";

vi.mock("idb-keyval", () => ({ createStore: vi.fn(), get: vi.fn(), set: vi.fn() }));

describe("custom gesture persistence", () => {
  it("distinguishes an empty library from a failed read", async () => {
    vi.mocked(get).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("blocked"));
    expect(await loadCustomGestures()).toEqual([]);
    expect(await loadCustomGestures()).toBeNull();
  });

  it("reports quota failures and successful retries", async () => {
    vi.mocked(set).mockRejectedValueOnce(new Error("quota")).mockResolvedValueOnce(undefined);
    expect(await saveCustomGestures([])).toBe(false);
    expect(await saveCustomGestures([])).toBe(true);
  });

  it("preserves motion timing and scale alongside legacy poses", async () => {
    const vector = Array(63).fill(0);
    const motion = { id: "m", label: "move", hands: 1, frames: [vector, vector], createdAt: 1,
      durationMs: 600, palmScale: 0.12 };
    vi.mocked(get).mockResolvedValueOnce([motion, { id: "p", label: "pose", vector, createdAt: 2 }]);
    expect(await loadCustomGestures()).toEqual([motion,
      { id: "p", label: "pose", frames: [vector], hands: 1, createdAt: 2 }]);
  });
});
