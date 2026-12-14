import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
  Context,
} from "aws-lambda";

import {
  parseAskRequest,
  ValidationError,
} from "../validation/ask-request.js";

import { askQuestion } from "../services/ask-service.js";
import { classifyUpstreamError } from "../http/upstream-errors.js";

export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context,
): Promise<APIGatewayProxyResultV2> {
  try {
    const request = parseAskRequest(event);

    console.log(
      JSON.stringify({
        message: "Processing ask request",
        requestId: context.awsRequestId,
        questionLength: request.question.length,
      }),
    );

    const result = await askQuestion(request.question);

    console.log(
      JSON.stringify({
        message: "Ask request completed",
        requestId: context.awsRequestId,
        sourceCount: result.sources.length,
        inputTokens: result.usage?.inputTokens,
        outputTokens: result.usage?.outputTokens,
        totalTokens: result.usage?.totalTokens,
      }),
    );

    return jsonResponse(200, {
      answer: result.answer,
      sources: result.sources,
      usage: result.usage,
      requestId: context.awsRequestId,
    });
  } catch (error: unknown) {
    console.error(
      JSON.stringify({
        message: "Ask function failed",
        requestId: context.awsRequestId,
        error: serializeError(error),
      }),
    );

    if (error instanceof ValidationError) {
      return jsonResponse(error.statusCode, {
        error: error.code,
        message: error.message,
        requestId: context.awsRequestId,
      });
    }

    const upstream = classifyUpstreamError(error);

    if (upstream) {
      return jsonResponse(upstream.statusCode, {
        error: upstream.code,
        message: upstream.message,
        requestId: context.awsRequestId,
      });
    }

    return jsonResponse(500, {
      error: "INTERNAL_ERROR",
      message: "Unable to process the request",
      requestId: context.awsRequestId,
    });
  }
}

function jsonResponse(
  statusCode: number,
  body: unknown,
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

function serializeError(
  error: unknown,
): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }

  return {
    value: String(error),
  };
}