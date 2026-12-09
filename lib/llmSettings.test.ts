import { describe, expect, it } from "vitest";
import {
  assertSupportedLlmConfig,
  getUnsupportedLlmMessage,
  validateLlmConfig,
} from "./llmSettings";

describe("llmSettings", () => {
  it("rejects legacy Mistral settings", () => {
    const result = validateLlmConfig({ service: "mistral", model: "mistral-large" });

    expect(result).toEqual({
      ok: false,
      message: "Mistral is no longer supported. Choose a supported provider.",
    });
    expect(getUnsupportedLlmMessage("mistral")).toContain("Mistral is no longer supported");
  });

  it("rejects empty model values", () => {
    expect(validateLlmConfig({ service: "together", model: "   " })).toEqual({
      ok: false,
      message: "LLM model is required.",
    });
  });

  it("allows null settings only when requested", () => {
    expect(validateLlmConfig(null)).toEqual({
      ok: false,
      message: "LLM provider and model are required.",
    });
    expect(validateLlmConfig(null, { allowNull: true })).toEqual({
      ok: true,
      value: null,
    });
  });

  it("throws clear runtime errors for unsupported or empty settings", () => {
    expect(() =>
      assertSupportedLlmConfig({ service: "mistral" as never, model: "legacy" })
    ).toThrow("Mistral is no longer supported");
    expect(() =>
      assertSupportedLlmConfig({ service: "together", model: "" })
    ).toThrow("LLM model is not configured");
  });
});
