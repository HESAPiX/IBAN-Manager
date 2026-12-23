import crypto from "node:crypto";

const rawKey = process.env.IBAN_ENCRYPTION_KEY || "";
let key;
try {
  key = Buffer.from(rawKey, "base64");
} catch {
  key = Buffer.alloc(0);
}
if (key.length !== 32) {
  throw new Error("IBAN_ENCRYPTION_KEY, 32 baytlık base64 anahtar olmalıdır.");
}

export function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64url")).join(".");
}

export function decrypt(payload) {
  const [ivPart, tagPart, dataPart] = String(payload).split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("Şifreli IBAN verisi geçersiz.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function normalizeIban(value) {
  return String(value || "").replace(/\\s+/g, "").toUpperCase();
}

export function maskIban(value) {
  const normalized = normalizeIban(value);
  return normalized.length < 8 ? "••••" : normalized.slice(0, 4) + " •••• •••• •••• " + normalized.slice(-4);
}
