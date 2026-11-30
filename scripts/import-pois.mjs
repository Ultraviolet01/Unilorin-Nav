// Usage: node scripts/import-pois.mjs [path/to/pois.json]   (needs AWS creds + @aws-sdk/client-dynamodb installed)
// Photos uploaded by the field team live only in the table, so existing `photo` / `photos` are kept unless pois.json sets them.
import { readFileSync } from "node:fs";
import { DynamoDBClient, GetItemCommand, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";

const file = process.argv[2] ?? "data/pois.json";
const TableName = process.env.TABLE_NAME ?? "UnilorinPOIs";
const client = new DynamoDBClient({ region: process.env.AWS_REGION ?? "eu-north-1" });
const pois = JSON.parse(readFileSync(file, "utf8"));
let kept = 0;
for (const p of pois) {
  const item = { ...p };
  if (!item.photo && !item.photos) {
    const old = await client.send(new GetItemCommand({ TableName, Key: { id: { S: p.id } }, ProjectionExpression: "photo, photos, photoUpdated" }));
    if (old.Item?.photo?.S) { item.photo = old.Item.photo.S; if (old.Item.photoUpdated?.S) item.photoUpdated = old.Item.photoUpdated.S; kept++; }
    if (old.Item?.photos?.L?.length) item.photos = old.Item.photos.L.map((x) => x.S);
  }
  await client.send(new PutItemCommand({ TableName, Item: marshall(item, { removeUndefinedValues: true }) }));
}
console.log(`imported ${pois.length} places (${kept} kept their uploaded photo)`);
