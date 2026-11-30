# AWS setup, Unilorin Nav

**Status: deployed** to the project's region **eu-north-1 (Stockholm)** on the Free plan.

| Piece | AWS service | Name / address |
|---|---|---|
| Website | AWS Amplify Hosting, connected to GitHub (`Ultraviolet01/Unilorin-Nav`, branch `main`) | **https://main.d3dk1xzoo5ual9.amplifyapp.com**, app "Unilorin Nav", id `d3dk1xzoo5ual9` |
| Pins API | API Gateway HTTP API → Lambda → DynamoDB | `https://i9h6rn4lwh.execute-api.eu-north-1.amazonaws.com/pois` |
| Pins database | DynamoDB (on-demand) | table from stack output `TableName` (162 pins) |
| "Amazon Map" view | Amazon Location Service (HERE Explore style) + key restricted to map tiles, this map, this site | map `unilorin-nav-map`, key `unilorin-nav-web-key` |
| Shared walks (opt-in) | API Gateway `POST /walks` and `POST /walks/forget` → Lambda → DynamoDB | table from stack output `WalkTableName`; see `docs/PRIVACY.md` |
| Place photos | private S3 bucket → CloudFront (origin access control); team uploads via `POST /photos/upload-link` → signed S3 form; S3 → EventBridge → Lambda attaches the photo to the place | photos at **https://d2c0reqigeaay.cloudfront.net**, bucket `unilorin-nav-photobucket-umd0pg3asszb`, distribution `EF25C5FWQT8MV` |
| Photo access logs | CloudFront → CloudWatch Logs (us-east-1, 30-day retention) | log group `/unilorin-nav/cloudfront/photos`, stack `unilorin-nav-cdn-logs` (`infra/cdn-logs.yaml`) |
| Everything above except the website and the photo logs | one CloudFormation stack | `unilorin-nav` (`infra/template.yaml`) |

Not used: Cognito (no logins: photo uploads use a shared team code), WAF (the photo distribution only serves cached images).
The Map (OpenStreetMap), Dark and Satellite views do not use AWS; "Amazon Map" is the AWS-powered view and is offered only on builds that have the Amazon Location settings.

## Publishing changes (automatic)
Every push to the **`main`** branch on GitHub makes Amplify build (`amplify.yml`) and publish the site (about 2–3 minutes).
Other branches do not deploy. The four settings the build needs are stored in Amplify (*Hosting → Environment variables*):
`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AWS_REGION`, `NEXT_PUBLIC_LOCATION_MAP_NAME`, `NEXT_PUBLIC_LOCATION_API_KEY`.
The app is a **static export**, so its Amplify platform must stay on *Web* (static), the server-rendered "Next.js (SSR)" mode fails with
`Can't find required-server-files.json`.

## Shared walks (opt-in) - currently OFF in the app
The app only offers sharing when the build has `NEXT_PUBLIC_WALK_SHARING=on` (Amplify → Hosting → Environment variables, then redeploy). It is **off** until the privacy review in `docs/PRIVACY.md` is done; walks are then kept on the phone only. The backend below stays deployed but nothing in the app calls it.
Students who tick **Save my walk** and choose **Share my walks** upload their GPS walks. The table holds a random code (made on the phone), the GPS points, time, length, kind and destination id. No name, phone or email. Rows delete themselves after 12 months (DynamoDB TTL on `expires`).
- **This is the only public write path.** Protections: strict validation (area around Ilorin, size, formats), route throttles (5 req/s for `/walks`, 2 for `/walks/forget`), at most 200 walks per code, 150 KB body limit, CORS limited to the site, and a Lambda that can only write that one table.
- **Anyone could still send junk.** Treat shared walks as untrusted: export them, look at them on a map, and only then merge (never automatically).
- **Take them out for review:** `WALK_TABLE=<WalkTableName> AWS_PROFILE=unilorin node scripts/export-walks.mjs shared-walks.kml`, then `node scripts/walks-to-paths.mjs shared-walks.kml --dry`.
- **Person asks to be deleted:** the app has "Stop sharing and delete my walks" (calls `/walks/forget`). Nothing else is needed.
- **If a stack update ever fails with `UPDATE_ROLLBACK_FAILED`:** `ContinueUpdateRollback` (skip the stuck resource), fix the template, then deploy through a change set. (This happened once: the API stage named routes that did not exist yet; `DependsOn` now orders them.)

## Place photos
- **Upload:** Field collector → Place → take up to **3 photos** (Remove undoes one) → Save, or Export tab → enter the team code once → "Upload N photos". The API checks the code and that the place exists, refuses a place that already has 3 photos (`MAX_PHOTOS` in the template), then returns a form valid **5 minutes** for **one JPEG of 1 KB–1 MB** at `photos/<place-id>/…`. Each photo appears in the place's gallery a few seconds later; the first photo also fills the older `photo` attribute.
- **Protection:** bucket fully private (Block Public Access, encryption, HTTPS only); only the CloudFront distribution can read `photos/*`; the upload Lambda can only write `photos/*` and read the places table; the save Lambda can only set `photo` on places that exist; upload route throttled to 2 req/s.
- **Team code leaked or a member leaves:** set a new one (the old one stops working at once):
  `aws cloudformation deploy --stack-name unilorin-nav --template-file infra/template.yaml --capabilities CAPABILITY_IAM --parameter-overrides PhotoUploadCode=<new code> --region eu-north-1` (other parameters keep their values).
- **Remove a bad photo:** delete the object in the bucket, then take its URL out of the place's `photos` list (`aws dynamodb update-item ... --update-expression "REMOVE photos, photo, photoUpdated"` clears all of them; re-add the good ones with `SET photos = :list`), then invalidate `/photos/<place-id>/*` on the distribution. Deleted or replaced photos stay recoverable for 30 days (bucket versioning).
- **Photos live only in DynamoDB**, not in `data/pois.json`; `npm run import-pois` keeps them.

## What protects it
- **API (read):** CORS allows only the website's address; rate limit 25 req/s (burst 50); the Lambda can only `Scan` its own table. No login, the data is public and read-only.
- **Map key:** can only fetch tiles of *this* map, and only when the request comes from the website (or `localhost:3000` for development). It is visible in the site's JavaScript, that is normal for map keys; the restrictions are the protection.
- Admin work is done with an IAM user (`Ultra`) with MFA, never the root user.

## If the website's address changes
(new branch, custom domain, new Amplify app) the API and the map key must be told, or the site loses its pins and Amazon map:
```bash
aws cloudformation deploy --stack-name unilorin-nav --template-file infra/template.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides AllowedOrigin=https://<new-site> AllowedReferer=https://<new-site>/*
```
(`ForceUpdate: true` in the template is what lets AWS change the allowed site of a key that was used recently.)

## Update the pins
Edit `data/pois.json` (or merge a field export), then load it:
```bash
TABLE_NAME=<TableName output> AWS_REGION=eu-north-1 AWS_PROFILE=unilorin npm run import-pois
```
The API caches for 5 minutes. If the table is empty or unreachable the app falls back to the bundled pins.

## Cost
Free plan with $100 credits. At this traffic everything is inside the free tier or pennies per month. Keep the billing alert on (AWS Settings → Billing).

## Remove everything
```bash
aws s3 rm s3://unilorin-nav-photobucket-umd0pg3asszb --recursive                   # empty the photo bucket first (and its old versions in the console)
aws cloudformation delete-stack --stack-name unilorin-nav-cdn-logs --region us-east-1
aws cloudformation delete-stack --stack-name unilorin-nav --region eu-north-1     # table, Lambdas, API, map, key, photo bucket, CloudFront
aws amplify delete-app --app-id d3dk1xzoo5ual9 --region eu-north-1               # the website
```
