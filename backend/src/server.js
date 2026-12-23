import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import helmet from "helmet";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import rateLimit from "express-rate-limit";
import argon2 from "argon2";
import { z } from "zod";
import { pool } from "./db.js";
import { encrypt, decrypt, normalizeIban, maskIban } from "./crypto.js";
import { requireAuth, requireAdmin, verifyPassword } from "./auth.js";

const app = express();
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || "0.0.0.0";
const PgSession = connectPgSimple(session);
const isProduction = process.env.NODE_ENV === "production";

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET en az 32 karakter olmalıdır.");
}
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);

app.disable("x-powered-by");
app.use(helmet({
  crossOriginResourcePolicy: { policy: "same-site" },
  // Mevcut tek dosyalı arayüz inline script ve onclick kullanıyor.
  // CSP bunları engellerse uygulamanın tüm etkileşimleri devre dışı kalır.
  contentSecurityPolicy: {
    directives: {
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
    },
  },
}));
app.use(express.json({ limit: "256kb" }));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  name: "iban.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 12,
  },
}));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });
const setupSchema = z.object({
  setupKey: z.string().min(24),
  email: z.string().email().max(254),
  displayName: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(128),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(128) });
const accountSchema = z.object({
  name: z.string().trim().min(1).max(120),
  owner: z.string().max(120).optional().default(""),
  iban: z.string().min(15).max(34),
  branch: z.string().max(120).optional().default(""),
  branchCode: z.string().max(30).optional().default(""),
  accountNumber: z.string().max(50).optional().default(""),
  currency: z.string().length(3).optional().default("TRY"),
  description: z.string().max(500).optional().default(""),
  tag: z.string().max(100).optional().default(""),
  note: z.string().max(2000).optional().default(""),
  color: z.string().max(30).optional().default(""),
  isFavorite: z.boolean().optional().default(false),
  isPinned: z.boolean().optional().default(false),
});
const contactSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().max(40).optional().default(""),
  email: z.string().max(254).optional().default(""),
  bankIds: z.array(z.string().uuid()).max(200).optional().default([]),
  note: z.string().max(2000).optional().default(""),
  color: z.string().max(30).optional().default(""),
  isFavorite: z.boolean().optional().default(false),
});

function accountDto(row) {
  const iban = decrypt(row.iban_ciphertext);
  return {
    id: row.id, name: row.name, owner: row.owner, iban,
    maskedIban: maskIban(iban), branch: row.branch, branchCode: row.branch_code,
    accountNumber: row.account_number, currency: row.currency,
    description: row.description, tag: row.tag, note: row.note, color: row.color,
    isFavorite: row.is_favorite, isPinned: row.is_pinned,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function contactDto(row) {
  return {
    id:row.id, name:row.name, phone:row.phone, email:row.email,
    bankIds:row.bank_ids, note:row.note, color:row.color,
    isFavorite:row.is_favorite, createdAt:row.created_at, updatedAt:row.updated_at,
  };
}

async function audit(req, action, entityType, entityId = null) {
  await pool.query(
    "INSERT INTO audit_logs(user_id, action, entity_type, entity_id, ip_address, user_agent) VALUES($1,$2,$3,$4,$5,$6)",
    [req.user?.id || null, action, entityType, entityId, req.ip || null, req.get("user-agent") || null],
  );
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected", timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

app.get("/api/setup/status", async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT EXISTS(SELECT 1 FROM users) AS initialized");
    res.json({ initialized: rows[0].initialized });
  } catch (error) { next(error); }
});

app.post("/api/setup/initialize", loginLimiter, async (req, res, next) => {
  try {
    const body = setupSchema.parse(req.body);
    const providedKey = Buffer.from(body.setupKey);
    const expectedKey = Buffer.from(process.env.INITIAL_SETUP_KEY || "");
    if (!expectedKey.length || providedKey.length !== expectedKey.length ||
        !crypto.timingSafeEqual(providedKey, expectedKey)) {
      return res.status(403).json({ error: "Kurulum anahtarı geçersiz." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize first-run setup attempts, including when the users table is empty.
      await client.query("SELECT pg_advisory_xact_lock(731904221)");
      const { rows: existing } = await client.query("SELECT id FROM users LIMIT 1");
      if (existing.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "İlk yönetici zaten oluşturulmuş." });
      }
      const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });
      const { rows } = await client.query(
        "INSERT INTO users(email, display_name, password_hash, role) VALUES(lower($1),$2,$3,'admin') RETURNING id,email,display_name,role",
        [body.email, body.displayName, passwordHash],
      );
      await client.query("COMMIT");
      req.session.userId = rows[0].id;
      res.status(201).json({ user: { id: rows[0].id, email: rows[0].email, displayName: rows[0].display_name, role: rows[0].role } });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) { next(error); }
});

app.post("/api/auth/login", loginLimiter, async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const { rows } = await pool.query(
      "SELECT id,email,display_name,role,password_hash FROM users WHERE email=lower($1) AND is_active=TRUE",
      [body.email],
    );
    if (!rows[0] || !(await verifyPassword(rows[0].password_hash, body.password))) {
      return res.status(401).json({ error: "E-posta veya şifre hatalı." });
    }
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.userId = rows[0].id;
      req.session.save(async (saveError) => {
        if (saveError) return next(saveError);
        req.user = rows[0];
        await audit(req, "login", "user", rows[0].id);
        res.json({ user: { id: rows[0].id, email: rows[0].email, displayName: rows[0].display_name, role: rows[0].role } });
      });
    });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("iban.sid", { httpOnly: true, secure: isProduction, sameSite: "lax" });
    res.status(204).end();
  });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: { id: req.user.id, email: req.user.email, displayName: req.user.display_name, role: req.user.role } });
});

app.get("/api/users", requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT id,email,display_name,role,is_active,created_at FROM users ORDER BY created_at");
    res.json({ users: rows });
  } catch (error) { next(error); }
});
app.post("/api/users", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email().max(254), displayName: z.string().trim().min(2).max(100),
      password: z.string().min(12).max(128), role: z.enum(["admin","member"]).default("member"),
    }).parse(req.body);
    const hash = await argon2.hash(body.password, { type: argon2.argon2id });
    const { rows } = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,role) VALUES(lower($1),$2,$3,$4) RETURNING id,email,display_name,role,is_active,created_at",
      [body.email, body.displayName, hash, body.role],
    );
    await audit(req, "create", "user", rows[0].id);
    res.status(201).json({ user: rows[0] });
  } catch (error) { next(error); }
});

app.patch("/api/users/:id", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const body = z.object({ isActive: z.boolean().optional(), role: z.enum(["admin", "member"]).optional() })
      .refine(value => Object.keys(value).length > 0).parse(req.body);
    if (req.params.id === req.user.id && body.isActive === false) {
      return res.status(400).json({ error: "Kendi yönetici hesabınızı buradan devre dışı bırakamazsınız." });
    }
    const { rows } = await pool.query(
      "UPDATE users SET is_active=COALESCE($2,is_active), role=COALESCE($3,role), updated_at=NOW() WHERE id=$1 RETURNING id,email,display_name,role,is_active,created_at",
      [req.params.id, body.isActive ?? null, body.role ?? null],
    );
    if (!rows[0]) return res.status(404).json({ error: "Kullanıcı bulunamadı." });
    await audit(req, "update", "user", req.params.id);
    res.json({ user: rows[0] });
  } catch (error) { next(error); }
});

app.get("/api/accounts", requireAuth, async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT * FROM bank_accounts ORDER BY is_pinned DESC, created_at DESC");
    res.json({ accounts: rows.map(accountDto) });
  } catch (error) { next(error); }
});
app.post("/api/accounts", requireAuth, async (req, res, next) => {
  try {
    const body = accountSchema.parse(req.body);
    const iban = normalizeIban(body.iban);
    if (!/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(iban)) return res.status(400).json({ error: "IBAN biçimi geçersiz." });
    const { rows } = await pool.query(
      `INSERT INTO bank_accounts(name,owner,iban_ciphertext,iban_last4,branch,branch_code,account_number,currency,description,tag,note,color,is_favorite,is_pinned,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [body.name,body.owner,encrypt(iban),iban.slice(-4),body.branch,body.branchCode,body.accountNumber,body.currency.toUpperCase(),body.description,body.tag,body.note,body.color,body.isFavorite,body.isPinned,req.user.id],
    );
    await audit(req, "create", "bank_account", rows[0].id);
    res.status(201).json({ account: accountDto(rows[0]) });
  } catch (error) { next(error); }
});
app.put("/api/accounts/:id", requireAuth, async (req, res, next) => {
  try {
    const body = accountSchema.partial().parse(req.body);
    const { rows: found } = await pool.query("SELECT * FROM bank_accounts WHERE id=$1", [req.params.id]);
    if (!found[0]) return res.status(404).json({ error: "IBAN kaydı bulunamadı." });
    const current = accountDto(found[0]);
    const merged = { ...current, ...body };
    const iban = normalizeIban(merged.iban);
    if (!/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(iban)) return res.status(400).json({ error: "IBAN biçimi geçersiz." });
    const { rows } = await pool.query(
      `UPDATE bank_accounts SET name=$2,owner=$3,iban_ciphertext=$4,iban_last4=$5,branch=$6,branch_code=$7,account_number=$8,currency=$9,description=$10,tag=$11,note=$12,color=$13,is_favorite=$14,is_pinned=$15,updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [req.params.id,merged.name,merged.owner,encrypt(iban),iban.slice(-4),merged.branch,merged.branchCode,merged.accountNumber,merged.currency.toUpperCase(),merged.description,merged.tag,merged.note,merged.color,merged.isFavorite,merged.isPinned],
    );
    await audit(req, "update", "bank_account", req.params.id);
    res.json({ account: accountDto(rows[0]) });
  } catch (error) { next(error); }
});
app.delete("/api/accounts/:id", requireAuth, async (req, res, next) => {
  try {
    await pool.query("UPDATE contacts SET bank_ids=array_remove(bank_ids,$1), updated_at=NOW() WHERE $1=ANY(bank_ids)", [req.params.id]);
    const result = await pool.query("DELETE FROM bank_accounts WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "IBAN kaydı bulunamadı." });
    await audit(req, "delete", "bank_account", req.params.id);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.get("/api/contacts", requireAuth, async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT * FROM contacts ORDER BY created_at DESC");
    res.json({ contacts: rows.map(r => ({
      id:r.id,name:r.name,phone:r.phone,email:r.email,bankIds:r.bank_ids,note:r.note,
      color:r.color,isFavorite:r.is_favorite,createdAt:r.created_at,updatedAt:r.updated_at,
    })) });
  } catch (error) { next(error); }
});
app.post("/api/contacts", requireAuth, async (req, res, next) => {
  try {
    const b = contactSchema.parse(req.body);
    const { rows } = await pool.query(
      "INSERT INTO contacts(name,phone,email,bank_ids,note,color,is_favorite,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [b.name,b.phone,b.email,b.bankIds,b.note,b.color,b.isFavorite,req.user.id],
    );
    await audit(req,"create","contact",rows[0].id);
    res.status(201).json({ contact: contactDto(rows[0]) });
  } catch (error) { next(error); }
});
app.put("/api/contacts/:id", requireAuth, async (req, res, next) => {
  try {
    const b = contactSchema.partial().parse(req.body);
    const { rows: old } = await pool.query("SELECT * FROM contacts WHERE id=$1",[req.params.id]);
    if (!old[0]) return res.status(404).json({ error: "Kişi bulunamadı." });
    const v = {name:old[0].name,phone:old[0].phone,email:old[0].email,bankIds:old[0].bank_ids,note:old[0].note,color:old[0].color,isFavorite:old[0].is_favorite,...b};
    const { rows } = await pool.query(
      "UPDATE contacts SET name=$2,phone=$3,email=$4,bank_ids=$5,note=$6,color=$7,is_favorite=$8,updated_at=NOW() WHERE id=$1 RETURNING *",
      [req.params.id,v.name,v.phone,v.email,v.bankIds,v.note,v.color,v.isFavorite],
    );
    await audit(req,"update","contact",req.params.id);
    res.json({contact:contactDto(rows[0])});
  } catch (error) { next(error); }
});
app.delete("/api/contacts/:id", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("DELETE FROM contacts WHERE id=$1",[req.params.id]);
    if (!result.rowCount) return res.status(404).json({error:"Kişi bulunamadı."});
    await audit(req,"delete","contact",req.params.id);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.get("/api/history", requireAuth, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100,1),500);
    const { rows } = await pool.query(
      `SELECT h.id,h.action,h.account_id,h.channel,h.created_at,b.name AS bank_name,b.iban_ciphertext
       FROM activity_history h LEFT JOIN bank_accounts b ON b.id=h.account_id
       ORDER BY h.created_at DESC LIMIT $1`,[limit],
    );
    res.json({ history: rows.map(r => ({
      id:r.id, type:r.action, bankId:r.account_id, bankName:r.bank_name || "Silinmiş hesap",
      iban:r.iban_ciphertext ? decrypt(r.iban_ciphertext) : "", via:r.channel, ts:r.created_at,
    })) });
  } catch (error) { next(error); }
});
app.post("/api/history", requireAuth, async (req, res, next) => {
  try {
    const b = z.object({action:z.enum(["view","copy","share"]),accountId:z.string().uuid().nullable().optional(),channel:z.string().max(40).nullable().optional()}).parse(req.body);
    const { rows } = await pool.query(
      "INSERT INTO activity_history(user_id,account_id,action,channel) VALUES($1,$2,$3,$4) RETURNING *",
      [req.user.id,b.accountId || null,b.action,b.channel || null],
    );
    res.status(201).json({entry:rows[0]});
  } catch (error) { next(error); }
});

// Serve the existing web client from the same origin as the API.
const WEB_ROOT = path.resolve(process.cwd(), process.env.WEB_ROOT || "..");
app.use("/backend", (_req, res) => res.sendStatus(404));
app.use(express.static(WEB_ROOT, {
  index: "index.html",
  dotfiles: "deny",
  etag: true,
  maxAge: 0,
  setHeaders(res, filePath) {
    if (/\.(html|js|css|json)$/i.test(filePath)) res.setHeader("Cache-Control", "no-cache");
  },
}));

app.delete("/api/history", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM activity_history");
    await audit(req, "delete", "activity_history", null);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.use((error, _req, res, _next) => {
  if (error?.name === "ZodError") return res.status(400).json({ error: "İstek verileri geçersiz.", details: error.issues.map(i => ({path:i.path,message:i.message})) });
  if (error?.code === "23505") return res.status(409).json({ error: "Bu kayıt zaten mevcut." });
  console.error("[api]", error);
  res.status(500).json({ error: "Sunucu hatası. Ayrıntılar güvenlik için gizlendi." });
});

const server = app.listen(PORT, HOST, () => console.log(`IBAN Manager API ${HOST}:${PORT} üzerinde çalışıyor.`));
async function shutdown() {
  server.close(async () => { await pool.end(); process.exit(0); });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
