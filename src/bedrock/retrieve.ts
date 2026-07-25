import {
  RetrieveCommand,
  type KnowledgeBaseRetrievalResult,
} from "@aws-sdk/client-bedrock-agent-runtime";

import { bedrockAgentRuntimeClient } from "./clients.js";
import { env } from "../config/env.js";

export type RetrievedChunk = {
  text: string;
  score?: number;
  sourceUri?: string;
};

export async function retrieveFromKnowledgeBase(
  question: string,
): Promise<RetrievedChunk[]> {
  const command = new RetrieveCommand({
    knowledgeBaseId: env.knowledgeBaseId,

    retrievalQuery: {
      text: question,
    },

    retrievalConfiguration: {
      managedSearchConfiguration: {
        numberOfResults: 5,
      },
    },
  });

  const response = await bedrockAgentRuntimeClient.send(command);

  return (response.retrievalResults ?? []).map(mapRetrievalResult);
}

function mapRetrievalResult(
    result: KnowledgeBaseRetrievalResult,
  ): RetrievedChunk {
    const chunk: RetrievedChunk = {
      text: result.content?.text ?? "",
    };
  
    if (result.score !== undefined) {
      chunk.score = result.score;
    }
  
    const sourceUri = extractSourceUri(result);
  
    if (sourceUri !== undefined) {
      chunk.sourceUri = sourceUri;
    }
  
    return chunk;
  }

function extractSourceUri(
  result: KnowledgeBaseRetrievalResult,
): string | undefined {
  const location = result.location;

  if (!location) {
    return undefined;
  }

  if (location.type === "S3" && location.s3Location?.uri) {
    return location.s3Location.uri;
  }

  if (location.type === "WEB" && location.webLocation?.url) {
    return location.webLocation.url;
  }

  return undefined;
}