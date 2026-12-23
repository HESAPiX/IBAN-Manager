import argon2 from "argon2";
import { pool } from "./db.js";

export async function requireAuth(req, res, next) {
  if (!req.session?.userId) return res.status(401).json({ error: "Oturum açmanız gerekiyor." });
  try {
    const { rows } = await pool.query(
      "SELECT id, email, display_name, role, pin_hash FROM users WHERE id = $1 AND is_active = TRUE",
      [req.session.userId],
    );
    if (!rows[0]) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "Oturum geçersiz." });
    }
    req.user = rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Bu işlem için yönetici yetkisi gerekiyor." });
  next();
}

export async function verifyPassword(hash, password) {
  return argon2.verify(hash, password);
}
