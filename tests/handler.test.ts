import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ askQuestion: vi.fn() }));

vi.mock("../src/services/ask-service.js", () => ({ askQuestion: mocks.askQuestion }));

import { handler } from "../src/ask/handler.js";
import { apiEvent, lambdaContext } from "./helpers.js";

type JsonResult = { statusCode: number; headers: Record<string, string>; body: string };

const call = async (body?: string) => (await handler(apiEvent(body === undefined ? {} : { body }), lambdaContext)) as JsonResult;

beforeEach(() => {
  mocks.askQuestion.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handler", () => {
  it("returns the answer with the request id", async () => {
    mocks.askQuestion.mockResolvedValue({ answer: "42", sources: ["s3://b/1.md"], usage: { totalTokens: 3 } });

    const result = await call(JSON.stringify({ question: " q " }));

    expect(mocks.askQuestion).toHaveBeenCalledWith("q");
    expect(result.statusCode).toBe(200);
    expect(result.headers).toEqual({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    expect(JSON.parse(result.body)).toEqual({ answer: "42", sources: ["s3://b/1.md"], usage: { totalTokens: 3 }, requestId: "req-123" });
  });

  it("maps validation errors to 400 without calling the service", async () => {
    const result = await call("{oops");

    expect(mocks.askQuestion).not.toHaveBeenCalled();
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({ error: "VALIDATION_ERROR", message: "Request body must be valid JSON", requestId: "req-123" });
  });

  it("hides internal errors behind a generic 500 and logs them", async () => {
    mocks.askQuestion.mockRejectedValue(new Error("secret internal detail"));

    const result = await call(JSON.stringify({ question: "q" }));

    expect(result.statusCode).toBe(500);
    expect(result.body).not.toContain("secret internal detail");
    expect(JSON.parse(result.body)).toEqual({ error: "INTERNAL_ERROR", message: "Unable to process the request", requestId: "req-123" });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("secret internal detail"));
  });

  it("logs the question length, never the question itself", async () => {
    mocks.askQuestion.mockResolvedValue({ answer: "42", sources: [] });

    await call(JSON.stringify({ question: "my private question" }));

    const logged = vi.mocked(console.log).mock.calls.map(([line]) => String(line)).join("\n");
    expect(logged).toContain('"questionLength":19');
    expect(logged).not.toContain("my private question");
  });

  const awsError = (name: string) => Object.assign(new Error(`${name} from Bedrock`), { name });

  it.each([
    ["ThrottlingException", 429, "UPSTREAM_THROTTLED"],
    ["ServiceQuotaExceededException", 429, "UPSTREAM_THROTTLED"],
    ["ServiceUnavailableException", 503, "UPSTREAM_UNAVAILABLE"],
    ["ModelNotReadyException", 503, "UPSTREAM_UNAVAILABLE"],
    ["ModelTimeoutException", 503, "UPSTREAM_UNAVAILABLE"],
  ])("maps %s to a retryable %i", async (name, statusCode, code) => {
    mocks.askQuestion.mockRejectedValue(awsError(name));

    const result = await call(JSON.stringify({ question: "q" }));

    expect(result.statusCode).toBe(statusCode);
    expect(JSON.parse(result.body)).toMatchObject({ error: code, requestId: "req-123" });
    expect(result.body).not.toContain("from Bedrock");
  });

  it.each(["AccessDeniedException", "ValidationException", "ResourceNotFoundException"])(
    "keeps %s as a generic 500",
    async (name) => {
      mocks.askQuestion.mockRejectedValue(awsError(name));

      const result = await call(JSON.stringify({ question: "q" }));

      expect(result.statusCode).toBe(500);
      expect(JSON.parse(result.body).error).toBe("INTERNAL_ERROR");
    },
  );
});
