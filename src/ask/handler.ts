import type {
    APIGatewayProxyEventV2,
    APIGatewayProxyResultV2,
    Context,
  } from "aws-lambda";
  
  export async function handler(
    event: APIGatewayProxyEventV2,
    context: Context,
  ): Promise<APIGatewayProxyResultV2> {
    console.log(
      JSON.stringify({
        message: "Ask function invoked",
        requestId: context.awsRequestId,
        path: event.rawPath,
        method: event.requestContext.http.method,
      }),
    );
  
    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        message: "TypeScript Lambda works",
        requestId: context.awsRequestId,
      }),
    };
  }