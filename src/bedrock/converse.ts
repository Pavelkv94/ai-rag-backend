import {
    ConverseCommand,
    type ContentBlock,
  } from "@aws-sdk/client-bedrock-runtime";
  
  import { bedrockRuntimeClient } from "./clients.js";
  import { RAG_SYSTEM_PROMPT } from "./prompts.js";
  import { env } from "../config/env.js";
  import type { RetrievedChunk } from "./retrieve.js";
  
  export type ConverseResult = {
    answer: string;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  
  export async function answerWithClaude(
    question: string,
    chunks: RetrievedChunk[],
  ): Promise<ConverseResult> {
    const context = buildContext(chunks);
  
    const command = new ConverseCommand({
      modelId: env.modelId,
  
      system: [
        {
          text: RAG_SYSTEM_PROMPT,
        },
      ],
  
      messages: [
        {
          role: "user",
          content: [
            {
              text: buildUserMessage(question, context),
            },
          ],
        },
      ],
  
    // Claude Sonnet 4.5 / Haiku 4.5 reject temperature and topP together.
    inferenceConfig: {
      maxTokens: 1_000,
      temperature: 0.2,
    },
    });
  
    const response = await bedrockRuntimeClient.send(command);
  
    const answer = extractText(response.output?.message?.content);
  
    if (!answer) {
      throw new Error("Bedrock returned an empty response");
    }
  
    const result: ConverseResult = {
      answer,
    };
  
    if (response.usage?.inputTokens !== undefined) {
      result.inputTokens = response.usage.inputTokens;
    }
  
    if (response.usage?.outputTokens !== undefined) {
      result.outputTokens = response.usage.outputTokens;
    }
  
    if (response.usage?.totalTokens !== undefined) {
      result.totalTokens = response.usage.totalTokens;
    }
  
    return result;
  }
  
  function buildContext(chunks: RetrievedChunk[]): string {
    if (chunks.length === 0) {
      return "No relevant context was found.";
    }
  
    return chunks
      .map((chunk, index) => {
        const source = chunk.sourceUri
          ? `\nSource: ${chunk.sourceUri}`
          : "";
  
        return [
          `<document index="${index + 1}">`,
          chunk.text,
          source,
          "</document>",
        ].join("\n");
      })
      .join("\n\n");
  }
  
  function buildUserMessage(
    question: string,
    context: string,
  ): string {
    return `
  <context>
  ${context}
  </context>
  
  <question>
  ${question}
  </question>
  
  Answer the question using the supplied context.
  `.trim();
  }
  
  function extractText(
    content: ContentBlock[] | undefined,
  ): string {
    if (!content) {
      return "";
    }
  
    return content
      .flatMap((block) => {
        if ("text" in block && typeof block.text === "string") {
          return [block.text];
        }
  
        return [];
      })
      .join("\n")
      .trim();
  }