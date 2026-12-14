import { describe, expect, it } from "vitest";

import { parseAskRequest, ValidationError } from "../src/validation/ask-request.js";
import { apiEvent } from "./helpers.js";

const withBody = (body: string | undefined) => apiEvent(body === undefined ? {} : { body });

describe("parseAskRequest", () => {
  it("returns the trimmed question", () => {
    expect(parseAskRequest(withBody(JSON.stringify({ question: "  What is RAG?  " })))).toEqual({
      question: "What is RAG?",
    });
  });

  it("accepts exactly 2000 characters", () => {
    const question = "a".repeat(2_000);
    expect(parseAskRequest(withBody(JSON.stringify({ question }))).question).toHaveLength(2_000);
  });

  it.each([
    ["missing body", undefined, "Request body is required"],
    ["invalid JSON", "{not json", "Request body must be valid JSON"],
    ["array body", "[]", "Request body must be a JSON object"],
    ["null body", "null", "Request body must be a JSON object"],
    ["non-string question", JSON.stringify({ question: 42 }), "question must be a string"],
    ["missing question", JSON.stringify({}), "question must be a string"],
    ["blank question", JSON.stringify({ question: "   " }), "question must not be empty"],
    ["too long", JSON.stringify({ question: "a".repeat(2_001) }), "question must not exceed 2000 characters"],
  ])("rejects %s", (_name, body, message) => {
    const run = () => parseAskRequest(withBody(body));

    expect(run).toThrow(ValidationError);
    expect(run).toThrow(message);
  });

  it("measures the length after trimming", () => {
    const question = ` ${"a".repeat(2_000)} `;
    expect(() => parseAskRequest(withBody(JSON.stringify({ question })))).not.toThrow();
  });

  it("decodes a base64-encoded body", () => {
    const body = Buffer.from(JSON.stringify({ question: "Что такое RAG?" }), "utf8").toString("base64");

    expect(parseAskRequest(apiEvent({ body, isBase64Encoded: true }))).toEqual({ question: "Что такое RAG?" });
  });

  it("rejects a base64 body that does not contain JSON", () => {
    const body = Buffer.from("question=hi", "utf8").toString("base64");

    expect(() => parseAskRequest(apiEvent({ body, isBase64Encoded: true }))).toThrow("Request body must be valid JSON");
  });
});
