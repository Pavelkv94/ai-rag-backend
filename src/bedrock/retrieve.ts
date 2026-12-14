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

// Bedrock adds the document URI to every chunk's metadata under this key,
// independent of the data source type.
const SOURCE_URI_METADATA_KEY = "x-amz-bedrock-kb-source-uri";

function extractSourceUri(
  result: KnowledgeBaseRetrievalResult,
): string | undefined {
  const location = result.location;

  const fromLocation =
    location?.s3Location?.uri ??
    location?.webLocation?.url ??
    location?.confluenceLocation?.url ??
    location?.sharePointLocation?.url ??
    location?.salesforceLocation?.url ??
    location?.oneDriveLocation?.url ??
    location?.googleDriveLocation?.url ??
    location?.kendraDocumentLocation?.uri ??
    location?.customDocumentLocation?.id;

  if (fromLocation) {
    return fromLocation;
  }

  const fromMetadata = result.metadata?.[SOURCE_URI_METADATA_KEY];

  return typeof fromMetadata === "string" && fromMetadata.length > 0
    ? fromMetadata
    : undefined;
}
