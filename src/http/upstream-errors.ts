export type UpstreamFailure = {
  statusCode: 429 | 503;
  code: "UPSTREAM_THROTTLED" | "UPSTREAM_UNAVAILABLE";
  message: string;
};

// Exception names shared by @aws-sdk/client-bedrock-runtime and
// @aws-sdk/client-bedrock-agent-runtime. Matching on `name` covers both
// clients without importing their error classes.
const THROTTLED = new Set(["ThrottlingException", "ServiceQuotaExceededException"]);

const UNAVAILABLE = new Set(["ServiceUnavailableException", "ModelNotReadyException", "ModelTimeoutException"]);

/**
 * Maps transient Bedrock failures to a retryable HTTP status.
 * Returns undefined for everything else, which stays a generic 500.
 */
export function classifyUpstreamError(error: unknown): UpstreamFailure | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }

  if (THROTTLED.has(error.name)) {
    return {
      statusCode: 429,
      code: "UPSTREAM_THROTTLED",
      message: "The model is receiving too many requests. Please retry later.",
    };
  }

  if (UNAVAILABLE.has(error.name)) {
    return {
      statusCode: 503,
      code: "UPSTREAM_UNAVAILABLE",
      message: "The model is temporarily unavailable. Please retry later.",
    };
  }

  return undefined;
}
