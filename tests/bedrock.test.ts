import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentSend: vi.fn(),
  runtimeSend: vi.fn(),
}));

vi.mock("../src/bedrock/clients.js", () => ({
  bedrockAgentRuntimeClient: { send: mocks.agentSend },
  bedrockRuntimeClient: { send: mocks.runtimeSend },
}));

import { RetrieveCommand } from "@aws-sdk/client-bedrock-agent-runtime";
import { ConverseCommand } from "@aws-sdk/client-bedrock-runtime";

import { retrieveFromKnowledgeBase } from "../src/bedrock/retrieve.js";
import { answerWithClaude } from "../src/bedrock/converse.js";
import { RAG_SYSTEM_PROMPT } from "../src/bedrock/prompts.js";

beforeEach(() => {
  mocks.agentSend.mockReset();
  mocks.runtimeSend.mockReset();
});

describe("retrieveFromKnowledgeBase", () => {
  it("queries the configured knowledge base for 5 results", async () => {
    mocks.agentSend.mockResolvedValue({ retrievalResults: [] });

    await retrieveFromKnowledgeBase("What is RAG?");

    const command = mocks.agentSend.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(RetrieveCommand);
    expect(command.input).toEqual({
      knowledgeBaseId: "kb-test",
      retrievalQuery: { text: "What is RAG?" },
      retrievalConfiguration: { managedSearchConfiguration: { numberOfResults: 5 } },
    });
  });

  it("maps text, score and S3 / web source URIs", async () => {
    mocks.agentSend.mockResolvedValue({
      retrievalResults: [
        { content: { text: "chunk 1" }, score: 0.9, location: { type: "S3", s3Location: { uri: "s3://bucket/a.pdf" } } },
        { content: { text: "chunk 2" }, location: { type: "WEB", webLocation: { url: "https://example.com" } } },
        { content: {} },
      ],
    });

    expect(await retrieveFromKnowledgeBase("q")).toEqual([
      { text: "chunk 1", score: 0.9, sourceUri: "s3://bucket/a.pdf" },
      { text: "chunk 2", sourceUri: "https://example.com" },
      { text: "" },
    ]);
  });

  it("returns an empty list when nothing was retrieved", async () => {
    mocks.agentSend.mockResolvedValue({});
    expect(await retrieveFromKnowledgeBase("q")).toEqual([]);
  });
});

describe("answerWithClaude", () => {
  const reply = (content: unknown[], usage?: unknown) => ({ output: { message: { role: "assistant", content } }, usage });

  it("sends the system prompt, the documents and the question to the configured model", async () => {
    mocks.runtimeSend.mockResolvedValue(reply([{ text: "Answer" }]));

    await answerWithClaude("What is RAG?", [{ text: "Retrieval augmented generation", sourceUri: "s3://b/doc.md" }]);

    const command = mocks.runtimeSend.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(ConverseCommand);
    expect(command.input.modelId).toBe("model-test");
    expect(command.input.system).toEqual([{ text: RAG_SYSTEM_PROMPT }]);
    expect(command.input.inferenceConfig).toEqual({ maxTokens: 1_000, temperature: 0.2 });

    const message: string = command.input.messages[0].content[0].text;
    expect(message).toContain('<document index="1">\nRetrieval augmented generation\n\nSource: s3://b/doc.md\n</document>');
    expect(message).toContain("<question>\n  What is RAG?\n  </question>");
  });

  it("tells the model when no context was found", async () => {
    mocks.runtimeSend.mockResolvedValue(reply([{ text: "I don't know" }]));

    await answerWithClaude("q", []);

    expect(mocks.runtimeSend.mock.calls[0]?.[0].input.messages[0].content[0].text).toContain("No relevant context was found.");
  });

  it("joins text blocks, ignores other blocks and copies token usage", async () => {
    mocks.runtimeSend.mockResolvedValue(
      reply([{ text: "Part 1" }, { reasoningContent: {} }, { text: "Part 2" }], { inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
    );

    expect(await answerWithClaude("q", [])).toEqual({ answer: "Part 1\nPart 2", inputTokens: 10, outputTokens: 5, totalTokens: 15 });
  });

  it("throws on an empty answer", async () => {
    mocks.runtimeSend.mockResolvedValue(reply([{ text: "   " }]));
    await expect(answerWithClaude("q", [])).rejects.toThrow("Bedrock returned an empty response");
  });
});
