# AWS used by Unilorin Navigator, and the evidence

This page answers two questions for reviewers: **which AWS services does the project use**, and **where is each one used in the code**. Every claim has two kinds of proof:

1. **In the code**: a file and line you can open.
2. **In AWS**: a live check made with read-only AWS API calls on **30 Nov 2026** (the account number is masked, and the map key's secret value was not read).

Line numbers are for commit `668e2b7` (later edits may move them by a few lines; the function and resource names stay the same). Everything runs in **eu-north-1 (Stockholm)**, the project's selected Region, on the AWS Free plan, under an IAM user (never the root user).

## 1. Summary

| # | AWS service | What it does for the app | Where in the code | Live proof (30 Nov 2026) |
|---|---|---|---|---|
| 1 | **AWS Amplify Hosting** | Hosts the website and rebuilds it on every push to `main` | `amplify.yml` (build + security headers) | App `Unilorin Nav`, platform `WEB`, branch `main`, auto-build on, repo `Ultraviolet01/Unilorin-Nav`, domain `d3dk1xzoo5ual9.amplifyapp.com` |
| 2 | **Amazon API Gateway** (HTTP API) | Public API: `GET /pois`, `POST /walks`, `POST /walks/forget`, `POST /photos/upload-link`; CORS limited to the site; throttling | `infra/template.yaml:90` (`HttpApi`), `:109` `PoiRoute`, `:257` `WalkRoute`, `:264` `WalkForgetRoute`, `:449` `PhotoUploadRoute`, `:116` `ApiStage` | API `i9h6rn4lwh`, protocol HTTP, 4 routes, CORS origin = the Amplify site, throttles: 25 requests/s (burst 50) by default, `/walks` 5/s (burst 10), `/walks/forget` 2/s (burst 4), `/photos/upload-link` 2/s (burst 5) |
| 3 | **AWS Lambda** (Node.js 24) | `PoiFunction` returns the pins; `WalkFunction` validates and stores opt-in walks; `PhotoUploadFunction` signs upload forms; `PhotoSaveFunction` attaches an uploaded photo to its place | `infra/template.yaml:60` (pins), `:203` (walks), `:397` (photo upload), `:485` (photo save); standalone copy `lambda/getPOIs/index.mjs` | 4 functions, all `nodejs24.x`, handler `index.handler`, 10 s timeout (256 MB, photo save 128 MB) |
| 4 | **Amazon DynamoDB** (on demand) | `PoiTable` stores the pins; `WalkTable` stores shared walks (auto-expire after 12 months) | `infra/template.yaml:28` (`PoiTable`), `:164` (`WalkTable`, TTL at `:178`); loaded by `scripts/import-pois.mjs`, read by `scripts/export-walks.mjs` | `PoiTable`: **162 items** (46 with a photo), key `id`, pay-per-request. `WalkTable`: **0 items**, keys `owner` + `id`, TTL on `expires` **ENABLED** |
| 5 | **Amazon Location Service** | The "Amazon Map" view (HERE data) | `src/lib/mapStyle.ts:4-7` and `:65` (builds the tile style URL); `src/components/Navigator.tsx:9` and `:21` (offers the view); `infra/template.yaml:145` (`LocationMap`), `:152` (`LocationApiKey`) | Map `unilorin-nav-map` (style `VectorHereExplore`); key `unilorin-nav-web-key` allowed only `geo:GetMap*` on that one map, only from the live site and `localhost:3000` |
| 6 | **AWS CloudFormation** | One stack builds the whole backend, repeatably | `infra/template.yaml` (whole file, checked with `cfn-lint`) | Stack `unilorin-nav`: `UPDATE_ROLLBACK_COMPLETE` (last update rolled back, see section 6), **30 resources** |
| 7 | **AWS IAM** | Least-privilege roles for the four Lambda functions | `infra/template.yaml:39` (`PoiFunctionRole`: `dynamodb:Scan` only), `:182` (`WalkFunctionRole`: `PutItem`, `DeleteItem`, `Query` on the walks table), `:373` (`PhotoUploadFunctionRole`: `s3:PutObject` on `photos/*`, `dynamodb:GetItem`), `:464` (`PhotoSaveFunctionRole`: `dynamodb:UpdateItem`) | All four roles exist in the stack (`CREATE_COMPLETE`) |
| 8 | **Amazon S3** | Private bucket holding the place photos; the field team uploads with short-lived signed forms | `infra/template.yaml:280` (`PhotoBucket`), `:347` (`PhotoBucketPolicy`); `src/lib/photoupload.ts` (upload) | Public access blocked, encryption on, versioning on (old versions kept 30 days), HTTPS only; **48 photo files** |
| 9 | **Amazon CloudFront** | Serves the photos cached and fast; the only way to read the bucket (origin access control) | `infra/template.yaml:325` (`PhotoDistribution`), `:316` (`PhotoOAC`); access logs `infra/cdn-logs.yaml` | Distribution `EF25C5FWQT8MV`, managed cache and security-header policies; logs to CloudWatch in `us-east-1` |
| 10 | **Amazon EventBridge** | A new photo in S3 triggers the Lambda that attaches it to its place | `infra/template.yaml:517` (`PhotoSaveRule`), `:485` (`PhotoSaveFunction`) | Rule on `Object Created` under `photos/`, targets `PhotoSaveFunction` |

## 2. How a request travels, with the code at each step

**Pins (read):**
`Phone` calls `fetch(`${api}/pois`)` in `src/lib/pois.ts:27-30` (`loadPois`) → **API Gateway** `GET /pois` → **Lambda** `PoiFunction` (`infra/template.yaml:73`, a `Scan`) → **DynamoDB** `PoiTable`. If the API is empty or unreachable, `loadPois` falls back to the bundled `data/pois.json` (`src/lib/pois.ts:37`).

**Amazon Map (read):**
`getMapStyle("aws")` in `src/lib/mapStyle.ts:65` builds `https://maps.geo.<region>.amazonaws.com/maps/v0/maps/<map>/style-descriptor?key=...` → **Amazon Location Service** tiles. The key is restricted by the `LocationApiKey` resource (`infra/template.yaml:144-153`).

**Shared walks (write, opt-in, currently OFF in the app):**
`flushWalks` posts to `/walks` in `src/lib/walkshare.ts:52`, and `forgetWalks` to `/walks/forget` at `:64` → **API Gateway** (throttled, `infra/template.yaml:121`) → **Lambda** `WalkFunction` (`:215`, validation then `PutItem`/`DeleteItem`) → **DynamoDB** `WalkTable`. The sharing switch is `CAN_UPLOAD` at `src/lib/walkshare.ts:11`.

**Publishing the site:**
`git push` to `main` → **Amplify** runs `amplify.yml` (`npm ci`, `npm run build`, publishes `out/`) → live site. The four `NEXT_PUBLIC_*` settings are stored in Amplify, read at build time by `src/lib/mapStyle.ts:4-6`, `src/lib/pois.ts:27` and `src/lib/walkshare.ts:8`.

## 3. Live snapshot of the AWS project

Taken 30 Nov 2026 from AWS itself (read-only `Describe*`, `Get*` and a `Scan` count):

| Resource (CloudFormation logical id) | Type | State |
|---|---|---|
| `PoiTable` | DynamoDB table | UPDATE_COMPLETE, 162 items |
| `WalkTable` | DynamoDB table | UPDATE_COMPLETE, 0 items, TTL enabled |
| `PoiFunctionRole`, `WalkFunctionRole`, `PhotoUploadFunctionRole`, `PhotoSaveFunctionRole` | IAM roles | CREATE_COMPLETE |
| `PoiFunction`, `WalkFunction`, `PhotoUploadFunction`, `PhotoSaveFunction` | Lambda functions | CREATE_COMPLETE (photo functions UPDATE_COMPLETE) |
| `HttpApi`, `ApiStage` | API Gateway API and `$default` stage | UPDATE_COMPLETE |
| `PoiIntegration`, `WalkIntegration`, `PhotoUploadIntegration` | API Gateway integrations | CREATE_COMPLETE |
| `PoiRoute`, `WalkRoute`, `WalkForgetRoute`, `PhotoUploadRoute` | API Gateway routes | CREATE_COMPLETE |
| `ApiInvokePermission`, `WalkInvokePermission`, `PhotoUploadInvokePermission`, `PhotoSaveInvokePermission` | Lambda invoke permissions | CREATE_COMPLETE |
| `LocationMap` | Amazon Location map | UPDATE_COMPLETE |
| `PhotoBucket`, `PhotoBucketPolicy` | S3 bucket and its policy | UPDATE_COMPLETE / CREATE_COMPLETE |
| `PhotoDistribution`, `PhotoOAC` | CloudFront distribution and origin access control | CREATE_COMPLETE |
| `PhotoSaveRule` | EventBridge rule | CREATE_COMPLETE |
| `LocationApiKey` | Amazon Location API key | UPDATE_COMPLETE |

The stack as a whole is `UPDATE_ROLLBACK_COMPLETE`: the last update (up to 3 photos per place) failed to apply and was rolled back automatically, so the resources above are running the previous template. Outside the stack: the **Amplify app** `Unilorin Nav` (id `d3dk1xzoo5ual9`), connected to the GitHub repo, branch `main`, with automatic builds.

## 4. How to check it yourself (read-only)

Use an IAM user with the `unilorin` profile in `eu-north-1`:

```bash
aws cloudformation describe-stack-resources --stack-name unilorin-nav --region eu-north-1
aws amplify get-app --app-id d3dk1xzoo5ual9 --region eu-north-1
aws apigatewayv2 get-routes --api-id i9h6rn4lwh --region eu-north-1
aws dynamodb scan --table-name <TableName output> --select COUNT --region eu-north-1
curl -s https://i9h6rn4lwh.execute-api.eu-north-1.amazonaws.com/pois | head -c 200
```

The last command returns the live pins straight from DynamoDB through the API.

## 5. Not used

Cognito (no logins: photo uploads use a shared team code), WAF, Rekognition, Textract, App Runner and Lambda@Edge. Amazon Location **route calculation** is not used yet: directions run in the browser over our own traced network (`src/lib/graph.ts`, `src/lib/pois.ts`).

## 6. How AWS was operated while building

- AWS work was done with the **AWS MCP Server (Agent Toolkit for AWS)** from Claude Code, signed in as an **IAM user** with the `unilorin` profile, never the root user.
- Backend changes went through **CloudFormation change sets** (preview first, then execute); one failed update was recovered with `ContinueUpdateRollback` and fixed with a `DependsOn` (see `docs/AWS-SETUP.md`).
- The photo pipeline (S3, CloudFront, EventBridge, two Lambdas) was added the same way. The later update for up to 3 photos per place rolled back three times with "The security token included in the request is invalid" (the stack returned to its previous working state each time); the template change is on `main` and is still to be deployed.
- Costs: all services are pay-per-use at tiny volumes; keep the billing alert on (AWS Settings, Billing).
