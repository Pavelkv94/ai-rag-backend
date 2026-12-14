import type { APIGatewayProxyEventV2 } from "aws-lambda";

export type AskRequest = {
  question: string;
};

export class ValidationError extends Error {
  readonly statusCode = 400;
  readonly code = "VALIDATION_ERROR";

  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export function parseAskRequest(
  event: APIGatewayProxyEventV2,
): AskRequest {
  if (!event.body) {
    throw new ValidationError("Request body is required");
  }

  // HTTP API passes the body base64-encoded when it treats the payload as
  // binary (for example, a request sent without a JSON content type).
  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  let body: unknown;

  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }

  if (!isRecord(body)) {
    throw new ValidationError("Request body must be a JSON object");
  }

  const question = body.question;

  if (typeof question !== "string") {
    throw new ValidationError("question must be a string");
  }

  const normalizedQuestion = question.trim();

  if (normalizedQuestion.length === 0) {
    throw new ValidationError("question must not be empty");
  }

  if (normalizedQuestion.length > 2_000) {
    throw new ValidationError(
      "question must not exceed 2000 characters",
    );
  }

  return {
    question: normalizedQuestion,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}