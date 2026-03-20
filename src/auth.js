const bcrypt = require("bcrypt");
const { prisma } = require("./db");

function getUser(req) {
  return req.session?.user ?? null;
}

function requireAuth(req, res, next) {
  if (req.session?.user) return next();
  req.session.returnTo = req.originalUrl;
  req.session.flash = { type: "error", message: "กรุณาเข้าสู่ระบบก่อน" };
  return res.redirect("/login");
}

function requireRole(...roles) {
  return (req, res, next) => {
    const user = req.session?.user;
    if (!user) return requireAuth(req, res, next);
    if (roles.includes(user.role)) return next();
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect("/events");
  };
}

async function authenticate(email, password) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user) return null;
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return null;
  return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
}

module.exports = { getUser, requireAuth, requireRole, authenticate };

