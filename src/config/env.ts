const required = (name: string): string => {
    const value = process.env[name];
  
    if (!value) {
      throw new Error(`Missing required environment variable: ${name}`);
    }
  
    return value;
  };
  
  export const env = {
    region: process.env.AWS_REGION ?? "eu-central-1",
    knowledgeBaseId: required("KNOWLEDGE_BASE_ID"),
    modelId: required("MODEL_ID"),
    appEnv: process.env.APP_ENV ?? "dev",
  } as const;