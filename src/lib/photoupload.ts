// Uploads one place photo for the map team: ask the API for a 5-minute signed form, then post the JPEG straight to S3.
// The photo appears in the app on its own once S3 reports it (EventBridge -> Lambda sets the place's photo).
const API = process.env.NEXT_PUBLIC_API_URL;
export const CAN_UPLOAD_PHOTOS = !!API;
export const MAX_PHOTOS = 3;   // must match MAX_PHOTOS in infra/template.yaml
const CODE_KEY = "unilorin-photo-code";

export const getUploadCode = () => { try { return localStorage.getItem(CODE_KEY) ?? ""; } catch { return ""; } };
export const setUploadCode = (c: string) => { try { localStorage.setItem(CODE_KEY, c.trim()); } catch { /* storage blocked */ } };

export async function uploadPhoto(code: string, poiId: string, photo: Blob): Promise<string> {
  if (!API) throw new Error("Photo upload isn't set up on this build");
  const r = await fetch(`${API}/photos/upload-link`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, poiId }) });
  if (r.status === 403) throw new Error("Wrong team code");
  if (r.status === 404) throw new Error("This place isn't in the online map yet");
  if (r.status === 409) throw new Error(`This place already has its ${MAX_PHOTOS} photos`);
  if (!r.ok) throw new Error(`Upload link failed (${r.status})`);
  const { url, key, fields } = (await r.json()) as { url: string; key: string; fields: Record<string, string> };
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", photo, "photo.jpg");   // the file must be the last field
  const up = await fetch(url, { method: "POST", body: form });
  if (!up.ok) throw new Error(up.status === 400 ? "Photo too big or not a JPEG" : `Upload failed (${up.status})`);
  return key;
}
