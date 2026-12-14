# ai-rag-backend

Serverless RAG-бэкенд на AWS: `POST /ask` принимает вопрос, достаёт контекст из Amazon Bedrock Knowledge Base и отвечает с помощью Claude (Bedrock Converse API).

```
Клиент ──SigV4──▶ API Gateway (HTTP API, IAM auth) ──▶ Lambda (Node.js 22)
                                                      ├─▶ Bedrock Knowledge Base: Retrieve
                                                      └─▶ Bedrock Converse: Claude Haiku 4.5
```

Подробная архитектура, IAM, параметры стека и ограничения описаны в [ARCH.md](ARCH.md).

## Требования

- Node.js 22, npm
- AWS SAM CLI и настроенный AWS-профиль
- Bedrock Knowledge Base и доступ к модели Claude в регионе деплоя (по умолчанию `eu-central-1`)

## Разработка

```bash
npm ci
npm run typecheck
npm test            # Vitest, без обращений к AWS
```

CI (GitHub Actions) запускает typecheck и тесты на каждый pull request.

## Деплой

```bash
npm run build                 # sam build (esbuild)
npm run deploy -- --guided    # первый раз: сохранит параметры в samconfig.toml
```

Основные параметры стека:

| Параметр | По умолчанию |
|---|---|
| `KnowledgeBaseId` | ID вашей Knowledge Base |
| `BedrockModelId` | `eu.anthropic.claude-haiku-4-5-20251001-v1:0` |
| `AppEnvironment` | `dev` |
| `ApiThrottleRateLimit` / `ApiThrottleBurstLimit` | `5` / `10` |
| `BudgetAlertEmail` | пусто, бюджет не создаётся |

URL эндпоинта выводится в output `AskApiUrl`.

## Вызов

API защищён IAM, поэтому запрос должен быть подписан SigV4:

```bash
eval "$(aws configure export-credentials --profile default --format env)"

curl -X POST "$ASK_API_URL" \
  --aws-sigv4 "aws:amz:eu-central-1:execute-api" \
  --user "$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-security-token: $AWS_SESSION_TOKEN" \
  -H "content-type: application/json" \
  -d '{"question":"Как правильно балансировать нагрузку?"}'
```

Локально, без API Gateway:

```bash
npm run local:ask     # sam local invoke с events/ask.json
```

## Контракт

Запрос: `{ "question": "..." }`, непустая строка длиной не больше 2000 символов после `trim()`.

Ответ `200`:

```json
{
  "answer": "…",
  "sources": ["s3://bucket/doc.pdf"],
  "usage": { "inputTokens": 3618, "outputTokens": 470, "totalTokens": 4088 },
  "requestId": "…"
}
```

| Код | `error` | Когда |
|---|---|---|
| 400 | `VALIDATION_ERROR` | невалидное тело запроса |
| 403 | — (API Gateway) | запрос не подписан или нет прав |
| 429 | — (API Gateway) / `UPSTREAM_THROTTLED` | троттлинг API или Bedrock; можно повторить позже |
| 503 | `UPSTREAM_UNAVAILABLE` | Bedrock временно недоступен |
| 500 | `INTERNAL_ERROR` | всё остальное, подробности только в логах |
