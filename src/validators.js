const { z } = require("zod");

const emailLike = z
  .string()
  .transform((v) => String(v || "").trim().toLowerCase())
  .refine((v) => /^[^\s@]+@[^\s@]+$/.test(v), { message: "อีเมลไม่ถูกต้อง" });

const loginSchema = z.object({
  email: emailLike,
  password: z.string().min(1),
});

const signupSchema = z
  .object({
    displayName: z.string().min(2).max(80),
    email: emailLike,
    password: z.string().min(8).max(72),
    confirmPassword: z.string().min(8).max(72),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "รหัสผ่านไม่ตรงกัน",
    path: ["confirmPassword"],
  });

const eventCreateSchema = z.object({
  title: z.string().min(3).max(120),
  description: z.string().max(5000).optional().or(z.literal("")),
  location: z.string().max(200).optional().or(z.literal("")),
  startsAt: z.string().min(1),
  endsAt: z.string().optional().or(z.literal("")),
  capacity: z.string().optional().or(z.literal("")),
  registrationCut: z.string().optional().or(z.literal("")),
  isPublished: z.string().optional(),
});

const evaluationSchema = z.object({
  rating: z
    .string()
    .transform((v) => Number(v))
    .refine((n) => Number.isInteger(n) && n >= 1 && n <= 5, { message: "คะแนนต้องอยู่ระหว่าง 1-5" }),
  comment: z.string().max(2000).optional().or(z.literal("")),
});

function parseCapacity(value) {
  if (!value) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

module.exports = { loginSchema, signupSchema, eventCreateSchema, evaluationSchema, parseCapacity };

