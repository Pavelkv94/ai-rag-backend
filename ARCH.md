# Архитектура `ai-rag-backend`

Serverless RAG-бэкенд на AWS: одна Lambda за HTTP API принимает вопрос, извлекает контекст из Amazon Bedrock Knowledge Base и генерирует ответ моделью Claude через Bedrock Converse API.

RAG-оркестрация ручная (два вызова: `Retrieve` → `Converse`), а не единый `RetrieveAndGenerate`. Это даёт контроль над промптом, форматом контекста и списком источников в ответе.

---

## 1. Стек

| Компонент | Выбор |
|---|---|
| Runtime | Node.js 22 (`nodejs22.x`), arm64 |
| Язык | TypeScript 7, `strict` |
| IaC / деплой | AWS SAM (`template.yaml`), сборка через esbuild |
| API | API Gateway HTTP API (payload v2) |
| Retrieval | Bedrock Agent Runtime — `RetrieveCommand` |
| Генерация | Bedrock Runtime — `ConverseCommand` |
| Модель по умолчанию | `eu.anthropic.claude-haiku-4-5-20251001-v1:0` (EU cross-region inference profile) |
| Тесты | Vitest, юнит-тесты в `tests/` (SDK-клиенты замоканы), CI на GitHub Actions |
| Трейсинг | AWS X-Ray (`Tracing: Active`) |

### Зависимости

В коде Lambda используются только два AWS SDK клиента:

- `@aws-sdk/client-bedrock-agent-runtime` — retrieval из Knowledge Base
- `@aws-sdk/client-bedrock-runtime` — Converse API

Третья запись в `dependencies` — `esbuild`. Она стоит там не потому, что нужна в рантайме, а потому что иначе не работает `sam build`; подробности в разделе 8. В бандл esbuild не попадает.

Dev: `typescript`, `vitest`, `@types/node`, `@types/aws-lambda`.

Никаких HTTP-фреймворков, ORM, валидационных или логгерных библиотек — Lambda работает напрямую с событием API Gateway.

---

## 2. Структура каталогов

```
.
├── ARCH.md                  # этот документ
├── template.yaml            # SAM: Lambda, HTTP API, IAM, параметры
├── package.json
├── tsconfig.json
├── events/
│   └── ask.json             # пример события API Gateway v2 для sam local invoke
├── src/
│   ├── ask/handler.ts       # Lambda entry point (handler.handler)
│   ├── validation/
│   │   └── ask-request.ts   # разбор и валидация тела запроса
│   ├── services/
│   │   └── ask-service.ts   # оркестрация RAG-сценария
│   ├── bedrock/
│   │   ├── clients.ts       # синглтоны SDK-клиентов
│   │   ├── retrieve.ts      # Knowledge Base retrieval
│   │   ├── converse.ts      # вызов модели
│   │   └── prompts.ts       # системный промпт
│   ├── config/env.ts        # чтение и проверка переменных окружения
│   └── http/upstream-errors.ts  # классификация ошибок Bedrock → 429 / 503
├── tests/                   # юнит-тесты Vitest (без обращений к AWS)
└── vitest.config.ts         # тестовые переменные окружения для src/config/env.ts
```

---

## 3. Слои

Зависимости направлены строго вниз: транспорт ничего не знает о Bedrock, а Bedrock-слой ничего не знает об HTTP.

```
handler (транспорт)  →  validation
                     →  services (сценарий)
                            →  bedrock (retrieve / converse / prompts / clients)
                                   →  config
```

### `src/ask/handler.ts` — транспортный слой

Единственный экспорт: `handler(event: APIGatewayProxyEventV2, context: Context)`.

Отвечает за: вызов валидации, вызов сценария, структурное логирование, маппинг ошибок в HTTP-ответ. Бизнес-логики не содержит.

Приватные хелперы: `jsonResponse(statusCode, body)` (ставит `content-type: application/json; charset=utf-8` и `cache-control: no-store`) и `serializeError(error)`.

### `src/validation/ask-request.ts` — валидация

- `type AskRequest = { question: string }`
- `class ValidationError extends Error` с `statusCode = 400` и `code = "VALIDATION_ERROR"`
- `parseAskRequest(event): AskRequest`

Валидация написана вручную на type guard'ах, без Zod/Ajv. Правила по порядку: тело присутствует → тело парсится как JSON → тело является объектом (не массив, не `null`) → `question` является строкой → после `trim()` непустая → длина не превышает 2000 символов. Наружу возвращается уже нормализованный (обрезанный) вопрос.

### `src/services/ask-service.ts` — сценарий

- `type AskResult = { answer: string; sources: string[]; usage?: { inputTokens?, outputTokens?, totalTokens? } }`
- `askQuestion(question): Promise<AskResult>`

Последовательно вызывает `retrieveFromKnowledgeBase`, затем `answerWithClaude`, после чего собирает результат: дедупликация `sourceUri` чанков через `Set` (`extractUniqueSources`) и сборка блока `usage` (`buildUsage`, возвращает `undefined`, если модель не отдала ни одного счётчика токенов).

### `src/bedrock/clients.ts`

Экспортирует `bedrockAgentRuntimeClient` и `bedrockRuntimeClient` как модульные синглтоны с `region: env.region`. Создаются на этапе импорта, то есть переиспользуются между инвокациями в тёплом контейнере.

Побочный эффект: импорт этого модуля тянет `config/env.ts`, поэтому отсутствие обязательной переменной окружения падает при инициализации модуля, а не при обработке запроса.

### `src/bedrock/retrieve.ts`

- `type RetrievedChunk = { text: string; score?: number; sourceUri?: string }`
- `retrieveFromKnowledgeBase(question): Promise<RetrievedChunk[]>`

Параметры `RetrieveCommand`: `knowledgeBaseId` из окружения, `retrievalQuery.text` — вопрос пользователя, `retrievalConfiguration.managedSearchConfiguration.numberOfResults: 5`.

`extractSourceUri` достаёт ссылку из `location`: для `type === "S3"` — `s3Location.uri`, для `type === "WEB"` — `webLocation.url`; остальные типы источников дают `undefined`.

### `src/bedrock/converse.ts`

- `type ConverseResult = { answer: string; inputTokens?, outputTokens?, totalTokens? }`
- `answerWithClaude(question, chunks): Promise<ConverseResult>`

`inferenceConfig`: `maxTokens: 1000`, `temperature: 0.2` — низкая температура под фактологические ответы по документам. `topP` намеренно не задаётся: Claude Sonnet 4.5 и Haiku 4.5 принимают либо `temperature`, либо `topP`, но не оба одновременно — иначе Bedrock отвечает `ValidationException`.

`buildContext` оборачивает каждый чанк в `<document index="N">` с строкой `Source: <uri>`; при пустом списке чанков подставляется `"No relevant context was found."`. `buildUserMessage` собирает финальное сообщение:

```
<context>
  <document index="1">…</document>
</context>

<question>
  …
</question>

Answer the question using the supplied context.
```

`extractText` склеивает все текстовые `ContentBlock` ответа. Если итог пустой — бросается `Error("Bedrock returned an empty response")`.

### `src/bedrock/prompts.ts`

`RAG_SYSTEM_PROMPT` — системный промпт с правилами: не выдумывать факты вне контекста, честно сообщать о недостатке информации, не упоминать внутренние детали (векторный поиск, чанки, retrieval, промпты, knowledge base), сохранять имена, даты, числа и термины из контекста.

### `src/config/env.ts`

Экспортирует `as const` объект `env`. Хелпер `required(name)` бросает `Error("Missing required environment variable: …")` для отсутствующих значений — принцип fail-fast на старте контейнера.

---

## 4. Поток обработки запроса

```mermaid
sequenceDiagram
    participant C as Клиент
    participant G as HTTP API Gateway
    participant H as handler.ts
    participant V as ask-request.ts
    participant S as ask-service.ts
    participant KB as Bedrock Agent Runtime
    participant M as Bedrock Runtime (Claude)

    C->>G: POST /ask {question}
    G->>H: APIGatewayProxyEventV2
    H->>V: parseAskRequest(event)
    V-->>H: AskRequest
    H->>S: askQuestion(question)
    S->>KB: RetrieveCommand (top-5)
    KB-->>S: RetrievedChunk[]
    S->>M: ConverseCommand (system + context + question)
    M-->>S: answer + usage
    S-->>H: AskResult
    H-->>G: 200 {answer, sources, usage, requestId}
    G-->>C: JSON
```

На один запрос приходится ровно два сетевых вызова к Bedrock, выполняемых строго последовательно (генерация зависит от результата retrieval).

---

## 5. Контракт API

### `POST /ask`

Эндпоинт защищён IAM-авторизацией, поэтому запрос должен быть подписан SigV4 для сервиса `execute-api`. Неподписанный запрос получает `403 Forbidden` от API Gateway, до Lambda он не доходит. Вызывающая сторона должна иметь право `execute-api:Invoke` на ARN маршрута.

Проверить эндпоинт из консоли можно штатным curl:

```bash
curl -X POST "$ASK_API_URL" \
  --aws-sigv4 "aws:amz:eu-central-1:execute-api" \
  --user "$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-security-token: $AWS_SESSION_TOKEN" \
  -H "content-type: application/json" \
  -d '{"question":"О чем говорится в загруженных документах?"}'
```

Заголовок `x-amz-security-token` нужен только для временных учётных данных.

Запрос:

```json
{ "question": "О чем говорится в загруженных документах?" }
```

Успешный ответ `200`:

```json
{
  "answer": "…",
  "sources": ["s3://bucket/doc.pdf"],
  "usage": { "inputTokens": 1234, "outputTokens": 210, "totalTokens": 1444 },
  "requestId": "…"
}
```

`sources` — дедуплицированные URI извлечённых чанков; может быть пустым массивом. `usage` отсутствует, если Bedrock не вернул счётчики токенов.

### Ошибки

| Код | Тело | Когда |
|---|---|---|
| 400 | `{ error: "VALIDATION_ERROR", message, requestId }` | любое нарушение правил валидации; `message` содержит конкретную причину |
| 403 | ответ API Gateway | запрос не подписан или у вызывающего нет `execute-api:Invoke` |
| 429 | ответ API Gateway | превышен троттлинг стейджа |
| 429 | `{ error: "UPSTREAM_THROTTLED", message, requestId }` | Bedrock вернул `ThrottlingException` или `ServiceQuotaExceededException`; запрос можно повторить позже |
| 503 | `{ error: "UPSTREAM_UNAVAILABLE", message, requestId }` | Bedrock вернул `ServiceUnavailableException`, `ModelNotReadyException` или `ModelTimeoutException` |
| 500 | `{ error: "INTERNAL_ERROR", message: "Unable to process the request", requestId }` | всё остальное: прочие ошибки AWS SDK (например, `AccessDeniedException`), пустой ответ модели, отсутствующая переменная окружения |

Коды 403 и 429 формирует API Gateway до вызова Lambda, поэтому `requestId` приложения в них отсутствует.

Детали внутренних ошибок наружу не отдаются — они попадают только в CloudWatch Logs.

### Логирование

Структурный JSON через `console.log` / `console.error`, три точки: старт (`requestId`, `questionLength`), успех (`requestId`, `sourceCount`, счётчики токенов), ошибка (`requestId`, сериализованная ошибка с `name`, `message`, `stack`). Текст самого вопроса и ответа в логи не пишется — только длина вопроса.

---

## 6. Конфигурация

| Переменная | Обязательна | Значение по умолчанию | Источник в SAM |
|---|---|---|---|
| `KNOWLEDGE_BASE_ID` | да | — | параметр `KnowledgeBaseId` |
| `MODEL_ID` | да | — | параметр `BedrockModelId` |
| `AWS_REGION` | нет | `eu-central-1` | подставляется runtime'ом Lambda |
| `APP_ENV` | нет | `dev` | параметр `AppEnvironment` |
| `NODE_OPTIONS` | — | `--enable-source-maps` | Globals в `template.yaml` |

---

## 7. Инфраструктура (`template.yaml`)

### Параметры

| Параметр | По умолчанию | Примечание |
|---|---|---|
| `KnowledgeBaseId` | `MXIFXGUDMM` | ID Bedrock Knowledge Base |
| `BedrockModelId` | `eu.anthropic.claude-haiku-4-5-20251001-v1:0` | inference profile, передаётся в Converse API |
| `BedrockFoundationModelId` | `anthropic.claude-haiku-4-5-20251001-v1:0` | базовая модель, используется только для IAM |
| `AppEnvironment` | `dev` | допустимо: `dev`, `staging`, `production` |
| `LogRetentionInDays` | `14` | срок хранения логов |
| `ApiThrottleRateLimit` | `5` | запросов в секунду в устойчивом режиме |
| `ApiThrottleBurstLimit` | `10` | максимальный всплеск одновременных запросов |
| `MonthlyBudgetUsd` | `10` | месячный бюджет аккаунта |
| `BudgetAlertEmail` | `""` | email для алертов; пустое значение отключает создание бюджета |

Двух параметров для модели требует cross-region inference: в рантайм уходит ID профиля, а в IAM-политике нужен ещё и ARN базовой модели. CloudFormation не умеет отрезать гео-префикс `eu.` от строки, поэтому базовый ID задан отдельно.

### Globals для функций

`Runtime: nodejs22.x`, `Architectures: [arm64]`, `MemorySize: 512`, `Timeout: 30`, `Tracing: Active`.

Таймаут 30 с согласован с потолком HTTP API Gateway (29 с) и покрывает последовательные retrieval + генерацию.

### `AskApi` — `AWS::Serverless::HttpApi`

API объявлен явно, а не создаётся неявно, чтобы им можно было управлять:

- `StageName: $default` — окружения разнесены по отдельным стекам со своими API ID, поэтому именованный стейдж добавил бы только лишний сегмент в URL
- `Auth: { EnableIamAuthorizer: true, DefaultAuthorizer: AWS_IAM }` — все маршруты требуют подписи SigV4
- `DefaultRouteSettings` — троттлинг из параметров плюс `DetailedMetricsEnabled: true` для метрик по маршруту

### `AskFunctionLogGroup` — `AWS::Logs::LogGroup`

Имя `/aws/lambda/ai-rag-ask-${AppEnvironment}`, `RetentionInDays` из параметра. Группа объявлена явно, потому что у `AWS::Serverless::Function` нет свойства для retention, а неявно созданная Lambda-группа хранит логи бессрочно. Функция привязана к группе через `LoggingConfig.LogGroup`, поэтому связь не зависит от совпадения имён.

Если функция уже существовала и успела создать эту группу сама, первый деплой упадёт с ошибкой «resource already exists» — группу нужно либо удалить, либо импортировать в стек.

### `AskFunction`

- Имя: `ai-rag-ask-${AppEnvironment}`
- `Handler: handler.handler`, `CodeUri: .`
- Событие: `HttpApi` с явным `ApiId: !Ref AskApi`, `POST /ask`
- Сборка: `BuildMethod: esbuild`, точка входа `src/ask/handler.ts`, `Format: cjs`, `Platform: node`, `Target: es2022`, `Minify: false`, `Sourcemap: true`

### `CostBudget` — `AWS::Budgets::Budget`

Создаётся по условию `HasBudgetAlertEmail`, то есть только если задан email. Два уведомления: фактические расходы свыше 80% лимита и прогнозируемые свыше 100%. Бюджет действует на весь аккаунт, а не на отдельный стек — это защита от расходов, которую троттлинг API не покрывает.

### IAM

1. `AWSLambdaBasicExecutionRole` — запись в CloudWatch Logs.
2. `bedrock:Retrieve` — сужено до конкретной KB: `arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:knowledge-base/${KnowledgeBaseId}`.
3. `bedrock:InvokeModel` на ARN inference-профиля в текущем регионе.
4. `bedrock:InvokeModel` на ARN базовой модели с подстановкой `*` вместо региона, но с условием `StringEquals` по `bedrock:InferenceProfileArn`. Регион приходится вайлдкардить, так как профиль маршрутизирует запросы по нескольким регионам ЕС и их список может меняться; доступ при этом ограничен вызовами именно через наш профиль.

### Outputs

`AskApiUrl` (URL эндпоинта, требует подписи SigV4), `AskFunctionName`, `AskFunctionArn`, `HttpApiId`, `AskFunctionLogGroupName`.

---

## 8. Сборка, запуск, деплой

| Команда | Действие |
|---|---|
| `npm run typecheck` | `tsc --noEmit` — только проверка типов |
| `npm test` / `npm run test:watch` | Vitest |
| `npm run validate` | `sam validate --lint` |
| `npm run build` | `sam build` (esbuild-бандл в `.aws-sam/`) |
| `npm run deploy` | `sam deploy` |
| `npm run local:ask` | `sam local invoke AskFunction --event events/ask.json` |

TypeScript не используется для эмита: `noEmit: true`, артефакт для Lambda собирает esbuild внутри `sam build`. `dist/` остаётся незадействованным.

### Почему `esbuild` лежит в `dependencies`

`sam build` не использует `node_modules` проекта напрямую. Он копирует исходники в скретч-каталог, выполняет там

```
npm install -q --no-audit --no-save --unsafe-perm --omit=dev
```

и затем ищет исполняемый файл esbuild **только** в `node_modules/.bin` этого каталога (либо в `PATH`). Из-за `--omit=dev` пакет из `devDependencies` туда не устанавливается, и сборка падает с `Cannot find esbuild`, даже когда локально esbuild установлен.

Поэтому esbuild перенесён в `dependencies`. На артефакт это не влияет: esbuild нигде не импортируется из `handler.ts`, а бандлер включает в выходной файл только достижимый по импортам код. Результат сборки — `handler.js` и `handler.js.map`, без `node_modules`.

Альтернатива — установка esbuild глобально в `PATH`, но тогда версия бандлера перестаёт фиксироваться в репозитории и сборка становится невоспроизводимой на другой машине и в CI.

### Проверка результата сборки

`sam build` не выполняет SAM-трансформацию: в `.aws-sam/build/template.yaml` остаётся тот же SAM-шаблон с `Transform`, а разворачивание в ресурсы API Gateway происходит уже в CloudFormation. Поэтому увидеть сгенерированные маршруты и авторайзеры локально нельзя — синтаксис проверяется через `sam validate --lint`, а итоговый набор ресурсов — через changeset при `sam deploy`.

`samconfig.toml` в `.gitignore` и создаётся локально при первом `sam deploy --guided`.

---

## 9. Соглашения в коде

- `tsconfig.json` включает не только `strict`, но и `noUncheckedIndexedAccess` и `exactOptionalPropertyTypes`. Из-за последнего опциональные поля присваиваются условно (`if (x !== undefined) result.x = x`), а не через литерал с возможным `undefined` — этим объясняется форма кода в `converse.ts`, `retrieve.ts` и `ask-service.ts`.
- Относительные импорты пишутся с расширением `.js` (требование `moduleResolution: NodeNext`), при том что `package.json` объявляет `"type": "commonjs"` и esbuild собирает в CJS.
- Ошибки предметной области — отдельные классы с полями `statusCode` и `code`; транспортный слой различает их через `instanceof`.
- SDK-клиенты создаются один раз на модуль, а не на запрос.

---

## 10. Текущие ограничения

Сознательно не реализовано на данном этапе:

- **Интеграционные тесты** — юнит-тесты покрывают валидацию, хендлер, сервис и Bedrock-слой с замоканными клиентами; прогона против реальных Bedrock/Knowledge Base в CI нет.
- **CI/CD** — нет workflow для `typecheck` / `test` / `sam validate` и деплоя через OIDC-роль.
- **Алармы CloudWatch** — метрики собираются (`DetailedMetricsEnabled`, X-Ray), но уведомлений по `Errors`, `Throttles` и `Duration` нет.
- **CORS** — не настроен, вызов из браузера напрямую не предполагается.
- **Reserved concurrency и DLQ** — не настроены; ограничение нагрузки сделано только на уровне троттлинга API.
- **Structured logger** — используется `console.log` с ручной сериализацией вместо Powertools for AWS Lambda.
- **Стриминг ответа** — используется unary `Converse`, а не `ConverseStream`. Переход потребует замены API Gateway на Lambda Function URL с `InvokeMode: RESPONSE_STREAM`, так как API Gateway не поддерживает потоковые ответы.
- **Guardrails for Bedrock** — защита от prompt injection ограничена текстом системного промпта.
- **Reranking и фильтрация по score** — все 5 извлечённых чанков уходят в модель без переоценки релевантности.
- **История диалога** — каждый запрос независим, состояние между запросами не хранится.
- **`src/http/`** — пока содержит только `upstream-errors.ts` (классификация ошибок Bedrock); `jsonResponse` по-прежнему живёт приватно в хендлере.
- **README** отсутствует; описание проекта есть только в `Description` шаблона SAM.
