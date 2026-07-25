import { BedrockAgentRuntimeClient } from "@aws-sdk/client-bedrock-agent-runtime";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";

import { env } from "../config/env.js";

export const bedrockAgentRuntimeClient =
  new BedrockAgentRuntimeClient({
    region: env.region,
  });

export const bedrockRuntimeClient =
  new BedrockRuntimeClient({
    region: env.region,
  });