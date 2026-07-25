import {
    retrieveFromKnowledgeBase,
    type RetrievedChunk,
  } from "../bedrock/retrieve.js";
  
  import {
    answerWithClaude,
    type ConverseResult,
  } from "../bedrock/converse.js";
  
  export type AskResult = {
    answer: string;
    sources: string[];
    usage?: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    };
  };
  
  export async function askQuestion(
    question: string,
  ): Promise<AskResult> {
    const chunks = await retrieveFromKnowledgeBase(question);
  
    const converseResult = await answerWithClaude(
      question,
      chunks,
    );
  
    const result: AskResult = {
      answer: converseResult.answer,
      sources: extractUniqueSources(chunks),
    };
  
    const usage = buildUsage(converseResult);
  
    if (usage !== undefined) {
      result.usage = usage;
    }
  
    return result;
  }
  
  function extractUniqueSources(
    chunks: RetrievedChunk[],
  ): string[] {
    return [
      ...new Set(
        chunks.flatMap((chunk) =>
          chunk.sourceUri ? [chunk.sourceUri] : [],
        ),
      ),
    ];
  }
  
  function buildUsage(
    result: ConverseResult,
  ): AskResult["usage"] {
    const usage: NonNullable<AskResult["usage"]> = {};
  
    if (result.inputTokens !== undefined) {
      usage.inputTokens = result.inputTokens;
    }
  
    if (result.outputTokens !== undefined) {
      usage.outputTokens = result.outputTokens;
    }
  
    if (result.totalTokens !== undefined) {
      usage.totalTokens = result.totalTokens;
    }
  
    return Object.keys(usage).length > 0
      ? usage
      : undefined;
  }