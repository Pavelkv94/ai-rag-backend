import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  answer: vi.fn(),
}));

vi.mock("../src/bedrock/retrieve.js", () => ({ retrieveFromKnowledgeBase: mocks.retrieve }));
vi.mock("../src/bedrock/converse.js", () => ({ answerWithClaude: mocks.answer }));

import { askQuestion } from "../src/services/ask-service.js";

beforeEach(() => {
  mocks.retrieve.mockReset();
  mocks.answer.mockReset();
});

describe("askQuestion", () => {
  it("retrieves context, answers with it and returns unique sources", async () => {
    const chunks = [
      { text: "a", sourceUri: "s3://b/1.md" },
      { text: "b", sourceUri: "s3://b/1.md" },
      { text: "c" },
      { text: "d", sourceUri: "s3://b/2.md" },
    ];
    mocks.retrieve.mockResolvedValue(chunks);
    mocks.answer.mockResolvedValue({ answer: "42", inputTokens: 1, outputTokens: 2, totalTokens: 3 });

    const result = await askQuestion("q");

    expect(mocks.answer).toHaveBeenCalledWith("q", chunks);
    expect(result).toEqual({
      answer: "42",
      sources: ["s3://b/1.md", "s3://b/2.md"],
      usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
    });
  });

  it("omits usage when the model reported no token counts", async () => {
    mocks.retrieve.mockResolvedValue([]);
    mocks.answer.mockResolvedValue({ answer: "42" });

    const result = await askQuestion("q");

    expect(result).toEqual({ answer: "42", sources: [] });
    expect("usage" in result).toBe(false);
  });
});
