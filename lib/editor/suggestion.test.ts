import { describe, expect, it } from "vitest";
import { advanceSuggestion, cleanCompletion, isEndOfLineContext, nextWordChunk } from "./suggestion";

describe("cleanCompletion", () => {
  it("normalises the model's leading whitespace to one space", () => {
    expect(cleanCompletion("   went to the store.", "Yesterday I", "")).toBe(" went to the store.");
  });

  it("adds a space after sentence punctuation", () => {
    expect(cleanCompletion("Then we left.", "We ate.", "")).toBe(" Then we left.");
  });

  it("trusts the model when finishing a word", () => {
    expect(cleanCompletion("lo world", "hel", "")).toBe("lo world");
  });

  it("does not double spaces when the text already ends with one", () => {
    expect(cleanCompletion(" went home.", "Yesterday I ", "")).toBe("went home.");
  });

  it("keeps the first line only and strips wrapping quotes", () => {
    expect(cleanCompletion('" and then we left.\nMore text"', "We ate", "")).toBe(" and then we left.");
  });

  it("returns nothing if the suggestion is already after the cursor", () => {
    expect(cleanCompletion(" the end", "This is", " the end of it")).toBe("");
  });

  it("trims overlap with the text after the cursor", () => {
    expect(cleanCompletion(" quick brown fox", "The", " fox jumps")).toBe(" quick brown");
  });

  it("returns empty for blank output", () => {
    expect(cleanCompletion("   ", "Hello", "")).toBe("");
  });
});

describe("advanceSuggestion", () => {
  it("shrinks the suggestion when typed text matches", () => {
    expect(advanceSuggestion(" world", " wo")).toBe("rld");
  });
  it("returns null when the text diverges or is fully typed", () => {
    expect(advanceSuggestion(" world", " x")).toBeNull();
    expect(advanceSuggestion(" world", " world")).toBeNull();
  });
});

describe("nextWordChunk", () => {
  it("takes leading space plus one word with punctuation", () => {
    expect(nextWordChunk(" world, and more")).toBe(" world,");
    expect(nextWordChunk("ing fast")).toBe("ing");
  });
});

describe("isEndOfLineContext", () => {
  it("allows only closing punctuation or whitespace after the cursor", () => {
    expect(isEndOfLineContext("")).toBe(true);
    expect(isEndOfLineContext(")")).toBe(true);
    expect(isEndOfLineContext(" more words")).toBe(false);
  });
});
