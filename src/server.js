require("dotenv/config");

const path = require("path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcrypt");

const { prisma } = require("./db");
const { authenticate, getUser, requireAuth, requireRole } = require("./auth");
const { loginSchema, signupSchema, eventCreateSchema, evaluationSchema, parseCapacity } = require("./validators");

const app = express();
// (nodemon reload trigger)

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use("/public", express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: false }));

app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true },
  })
);

app.use((req, res, next) => {
  res.locals.user = getUser(req);
  res.locals.flash = req.session.flash ?? null;
  req.session.flash = null;
  next();
});

app.get("/", (req, res) => res.redirect("/events"));

app.get("/login", (req, res) => res.render("auth/login"));

app.get("/signup", (req, res) => {
  if (req.session?.user) return res.redirect("/events");
  return res.render("auth/signup", { values: {}, errors: {} });
});

app.post("/signup", async (req, res) => {
  if (req.session?.user) return res.redirect("/events");

  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    req.session.flash = { type: "error", message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง" };
    return res.status(400).render("auth/signup", { values: req.body, errors: parsed.error.flatten().fieldErrors });
  }

  const email = parsed.data.email; // normalized in validator
  const displayName = parsed.data.displayName.trim();
  const passwordHash = await bcrypt.hash(parsed.data.password, 10);

  try {
    const user = await prisma.user.create({
      data: { email, displayName, passwordHash, role: "ATTENDEE" },
      select: { id: true, email: true, displayName: true, role: true },
    });

    req.session.user = user;
    req.session.flash = { type: "success", message: "สมัครสมาชิกสำเร็จ" };
    return res.redirect("/dashboard");
  } catch {
    req.session.flash = { type: "error", message: "อีเมลนี้ถูกใช้งานแล้ว" };
    return res.status(409).render("auth/signup", { values: req.body, errors: { email: ["อีเมลนี้ถูกใช้งานแล้ว"] } });
  }
});

app.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    req.session.flash = { type: "error", message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" };
    return res.redirect("/login");
  }
  const user = await authenticate(parsed.data.email, parsed.data.password);
  if (!user) {
    req.session.flash = { type: "error", message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" };
    return res.redirect("/login");
  }
  req.session.user = user;
  const to = req.session.returnTo || "/dashboard";
  req.session.returnTo = null;
  return res.redirect(to);
});

app.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/login"));
});

app.get("/dashboard", requireAuth, async (req, res) => {
  const now = new Date();
  if (req.session.user.role === "ATTENDEE") {
    const upcoming = await prisma.registration.findMany({
      where: { userId: req.session.user.id, cancelledAt: null, event: { isPublished: true, status: "APPROVED", startsAt: { gte: now } } },
      orderBy: { event: { startsAt: "asc" } },
      include: { event: { include: { owner: true, _count: { select: { registrations: true, checkIns: true } } } } },
      take: 6,
    });
    const attended = await prisma.checkIn.findMany({
      where: { userId: req.session.user.id, event: { isPublished: true, status: "APPROVED" } },
      orderBy: { createdAt: "desc" },
      include: { event: true },
      take: 6,
    });
    return res.render("dashboard/attendee", { upcoming, attended });
  }

  const pendingCount = await prisma.event.count({ where: { status: "PENDING" } });
  const myEvents = await prisma.event.findMany({
    where: req.session.user.role === "ADMIN" ? {} : { ownerId: req.session.user.id },
    orderBy: { startsAt: "desc" },
    include: { _count: { select: { registrations: true, checkIns: true } } },
    take: 8,
  });
  return res.render("dashboard/staff", { pendingCount, myEvents });
});

app.get("/my/history", requireAuth, async (req, res) => {
  const regs = await prisma.registration.findMany({
    where: { userId: req.session.user.id },
    orderBy: { createdAt: "desc" },
    include: {
      event: { include: { owner: true } },
    },
  });
  const checkIns = await prisma.checkIn.findMany({
    where: { userId: req.session.user.id },
    select: { eventId: true, createdAt: true },
  });
  const checkedMap = new Map(checkIns.map((c) => [c.eventId, c.createdAt]));
  res.render("me/history", { regs, checkedMap, now: new Date() });
});

app.get("/approvals", requireRole("ADMIN"), async (req, res) => {
  const where = { status: "PENDING" };
  const events = await prisma.event.findMany({
    where,
    orderBy: { createdAt: "asc" },
    include: { owner: true },
  });
  res.render("approvals/index", { events });
});

app.post("/approvals/:id/approve", requireRole("ADMIN"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");


  await prisma.event.update({
    where: { id: event.id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: req.session.user.id, rejectedReason: null },
  });
  req.session.flash = { type: "success", message: "อนุมัติกิจกรรมเรียบร้อย" };
  return res.redirect("/approvals");
});

app.post("/approvals/:id/reject", requireRole("ADMIN"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");
  
  const reason = (req.body?.reason ? String(req.body.reason) : "").trim();

  await prisma.event.update({
    where: { id: event.id },
    data: { status: "REJECTED", approvedAt: null, approvedById: req.session.user.id, rejectedReason: reason || null },
  });
  req.session.flash = { type: "success", message: "ปฏิเสธกิจกรรมเรียบร้อย" };
  return res.redirect("/approvals");
});

app.get("/events", async (req, res) => {
  const now = new Date();
  const q = req.query.q ? String(req.query.q) : "";
  const location = req.query.location ? String(req.query.location) : "";
  const status = req.query.status ? String(req.query.status) : "";
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;

  const and = [{ isPublished: true }, { status: "APPROVED" }];
  if (q) and.push({ title: { contains: q, mode: "insensitive" } });
  if (location) and.push({ location: { contains: location, mode: "insensitive" } });
  if (from && !Number.isNaN(from.getTime())) and.push({ startsAt: { gte: from } });
  if (to && !Number.isNaN(to.getTime())) and.push({ startsAt: { lte: to } });
  if (status === "upcoming") and.push({ startsAt: { gte: now } });
  if (status === "past") and.push({ startsAt: { lt: now } });

  const events = await prisma.event.findMany({
    where: { ownerId: req.session.user.id },
    orderBy: { startsAt: "asc" },
    include: { owner: true, _count: { select: { registrations: true, checkIns: true } } },
  });
  res.render("events/list", { events, now, filters: { q, location, status, from: req.query.from || "", to: req.query.to || "" } });
});

app.get("/events/new", requireRole("ORGANIZER"), (req, res) => {
  res.render("events/new", { values: {}, errors: {} });
});

app.post("/events/new", requireRole("ORGANIZER"), async (req, res) => {
  const parsed = eventCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    req.session.flash = { type: "error", message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง" };
    return res.status(400).render("events/new", { values: req.body, errors: parsed.error.flatten().fieldErrors });
  }

  const { title, description, location, startsAt, endsAt, capacity, registrationCut, isPublished } = parsed.data;
  const starts = new Date(startsAt);
  const ends = endsAt ? new Date(endsAt) : null;
  const cap = parseCapacity(capacity);
  const cut = registrationCut ? new Date(registrationCut) : null;

  if (Number.isNaN(starts.getTime()) || (ends && Number.isNaN(ends.getTime())) || (cut && Number.isNaN(cut.getTime()))) {
    req.session.flash = { type: "error", message: "รูปแบบวันเวลาไม่ถูกต้อง" };
    return res.status(400).render("events/new", { values: req.body, errors: {} });
  }
  if (ends && ends < starts) {
    req.session.flash = { type: "error", message: "เวลาสิ้นสุดต้องไม่น้อยกว่าเวลาเริ่ม" };
    return res.status(400).render("events/new", { values: req.body, errors: {} });
  }

  const event = await prisma.event.create({
    data: {
      title,
      description: description || null,
      location: location || null,
      startsAt: starts,
      endsAt: ends,
      capacity: cap,
      registrationCut: cut,
      isPublished: isPublished === "on",
      status: req.session.user.role === "PENDING",
      approvedAt: req.session.user.role === null,
      approvedById: req.session.user.role === null,
      ownerId: req.session.user.id,
    },
  });

  req.session.flash =
    req.session.user.role === "ADMIN"
      ? { type: "success", message: "สร้างกิจกรรมเรียบร้อย" }
      : { type: "info", message: "สร้างกิจกรรมแล้ว รอการอนุมัติ" };
  return res.redirect(`/events/${event.id}`);
});

app.get("/events/:id/edit", requireRole("ADMIN", "ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id) {
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect(`/events/${event.id}`);
  }

  const values = {
    title: event.title,
    description: event.description || "",
    location: event.location || "",
    startsAt: new Date(event.startsAt).toISOString().slice(0, 16),
    endsAt: event.endsAt ? new Date(event.endsAt).toISOString().slice(0, 16) : "",
    capacity: event.capacity ? String(event.capacity) : "",
    registrationCut: event.registrationCut ? new Date(event.registrationCut).toISOString().slice(0, 16) : "",
    isPublished: event.isPublished ? "on" : "",
  };
  return res.render("events/edit", { event, values, errors: {} });
});

app.post("/events/:id/edit", requireRole("ADMIN", "ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id) {
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect(`/events/${event.id}`);
  }

  const parsed = eventCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    req.session.flash = { type: "error", message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง" };
    return res.status(400).render("events/edit", { event, values: req.body, errors: parsed.error.flatten().fieldErrors });
  }

  const { title, description, location, startsAt, endsAt, capacity, registrationCut, isPublished } = parsed.data;
  const starts = new Date(startsAt);
  const ends = endsAt ? new Date(endsAt) : null;
  const cap = parseCapacity(capacity);
  const cut = registrationCut ? new Date(registrationCut) : null;

  if (Number.isNaN(starts.getTime()) || (ends && Number.isNaN(ends.getTime())) || (cut && Number.isNaN(cut.getTime()))) {
    req.session.flash = { type: "error", message: "รูปแบบวันเวลาไม่ถูกต้อง" };
    return res.status(400).render("events/edit", { event, values: req.body, errors: {} });
  }
  if (ends && ends < starts) {
    req.session.flash = { type: "error", message: "เวลาสิ้นสุดต้องไม่น้อยกว่าเวลาเริ่ม" };
    return res.status(400).render("events/edit", { event, values: req.body, errors: {} });
  }

  const shouldReapprove = req.session.user.role !== "ADMIN" && event.status === "APPROVED";

  await prisma.event.update({
    where: { id: event.id },
    data: {
      title,
      description: description || null,
      location: location || null,
      startsAt: starts,
      endsAt: ends,
      capacity: cap,
      registrationCut: cut,
      isPublished: isPublished === "on",
      status: shouldReapprove ? "PENDING" : event.status,
      approvedAt: shouldReapprove ? null : event.approvedAt,
      approvedById: shouldReapprove ? null : event.approvedById,
      rejectedReason: null,
    },
  });

  req.session.flash =
    shouldReapprove
      ? { type: "info", message: "บันทึกการแก้ไขแล้ว และต้องรอการอนุมัติใหม่" }
      : { type: "success", message: "บันทึกการแก้ไขเรียบร้อย" };
  return res.redirect(`/events/${event.id}`);
});

app.get("/events/:id", async (req, res) => {
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: {
      owner: true,
      _count: { select: { registrations: true, checkIns: true } },
      registrations: res.locals.user
        ? { where: { userId: res.locals.user.id, cancelledAt: null }, take: 1 }
        : false,
    },
  });
  if (!event) return res.status(404).render("misc/404");
  const canSeeUnapproved =
     res.locals.user && (res.locals.user.role === "ORGANIZER" && res.locals.user.id === event.ownerId);
  if ((event.status !== "APPROVED" || !event.isPublished) && !canSeeUnapproved) return res.status(404).render("misc/404");

  const meRegistered = Array.isArray(event.registrations) && event.registrations.length > 0;
  const cap = event.capacity ?? null;
  const now = new Date();
  const cut = event.registrationCut ?? null;
  const closedByTime = cut ? now > cut : false;
  const full = cap ? event._count.registrations >= cap : false;

  const canEvaluate = res.locals.user
    ? !!(await prisma.checkIn.findUnique({ where: { eventId_userId: { eventId: event.id, userId: res.locals.user.id } } }))
    : false;
  const alreadyEvaluated = res.locals.user
    ? !!(await prisma.evaluation.findUnique({ where: { eventId_userId: { eventId: event.id, userId: res.locals.user.id } } }))
    : false;

  res.render("events/detail", { event, meRegistered, full, closedByTime, now, canEvaluate, alreadyEvaluated });
});

if (req.session.user.role !== "ATTENDEE") {
  req.session.flash = { type: "error", message: "เฉพาะผู้เข้าร่วมเท่านั้นที่สมัครได้" };
  return res.redirect(`/events/${req.params.id}`);
}

app.post("/events/:id/register", requireAuth, async (req, res) => {
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { registrations: true } } },
  });
  if (!event || !event.isPublished || event.status !== "APPROVED") return res.status(404).render("misc/404");

  const now = new Date();
  if (event.registrationCut && now > event.registrationCut) {
    req.session.flash = { type: "error", message: "ปิดรับสมัครแล้ว" };
    return res.redirect(`/events/${event.id}`);
  }
  if (event.capacity && event._count.registrations >= event.capacity) {
    req.session.flash = { type: "error", message: "เต็มแล้ว" };
    return res.redirect(`/events/${event.id}`);
  }

  try {
    await prisma.registration.create({
      data: { eventId: event.id, userId: req.session.user.id },
    });
    req.session.flash = { type: "success", message: "สมัครเข้าร่วมเรียบร้อย" };
  } catch {
    req.session.flash = { type: "error", message: "คุณสมัครกิจกรรมนี้แล้ว" };
  }
  return res.redirect(`/events/${event.id}`);
});

app.get("/events/:id/evaluate", requireAuth, async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event || !event.isPublished || event.status !== "APPROVED") return res.status(404).render("misc/404");

  const checkIn = await prisma.checkIn.findUnique({
    where: { eventId_userId: { eventId: event.id, userId: req.session.user.id } },
  });
  if (!checkIn) {
    req.session.flash = { type: "error", message: "คุณสามารถประเมินได้หลังเช็กชื่อเข้าร่วมเท่านั้น" };
    return res.redirect(`/events/${event.id}`);
  }

  const existing = await prisma.evaluation.findUnique({
    where: { eventId_userId: { eventId: event.id, userId: req.session.user.id } },
  });
  if (existing) {
    req.session.flash = { type: "info", message: "คุณประเมินกิจกรรมนี้ไปแล้ว" };
    return res.redirect(`/events/${event.id}`);
  }

  return res.render("events/evaluate", { event, values: { rating: "5", comment: "" }, errors: {} });
});

app.post("/events/:id/evaluate", requireAuth, async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event || !event.isPublished || event.status !== "APPROVED") return res.status(404).render("misc/404");

  const checkIn = await prisma.checkIn.findUnique({
    where: { eventId_userId: { eventId: event.id, userId: req.session.user.id } },
  });
  if (!checkIn) {
    req.session.flash = { type: "error", message: "คุณสามารถประเมินได้หลังเช็กชื่อเข้าร่วมเท่านั้น" };
    return res.redirect(`/events/${event.id}`);
  }

  const parsed = evaluationSchema.safeParse(req.body);
  if (!parsed.success) {
    req.session.flash = { type: "error", message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง" };
    return res.status(400).render("events/evaluate", {
      event,
      values: req.body,
      errors: parsed.error.flatten().fieldErrors,
    });
  }

  try {
    await prisma.evaluation.create({
      data: {
        eventId: event.id,
        userId: req.session.user.id,
        rating: parsed.data.rating,
        comment: parsed.data.comment || null,
      },
    });
    req.session.flash = { type: "success", message: "ส่งแบบประเมินเรียบร้อย" };
    return res.redirect(`/events/${event.id}`);
  } catch {
    req.session.flash = { type: "error", message: "คุณส่งแบบประเมินไปแล้ว" };
    return res.redirect(`/events/${event.id}`);
  }
});

app.post("/events/:id/cancel", requireAuth, async (req, res) => {
  const reg = await prisma.registration.findUnique({
    where: { eventId_userId: { eventId: req.params.id, userId: req.session.user.id } },
  });
  if (!reg || reg.cancelledAt) {
    req.session.flash = { type: "error", message: "ไม่พบรายการสมัคร" };
    return res.redirect(`/events/${req.params.id}`);
  }
  await prisma.registration.update({
    where: { id: reg.id },
    data: { cancelledAt: new Date() },
  });
  req.session.flash = { type: "success", message: "ยกเลิกการสมัครแล้ว" };
  return res.redirect(`/events/${req.params.id}`);
});

app.post("/events/:id/delete", requireRole("ADMIN", "ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id) {
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect(`/events/${event.id}`);
  }

  await prisma.event.delete({ where: { id: event.id } });
  req.session.flash = { type: "success", message: "ลบกิจกรรมเรียบร้อย" };
  return res.redirect("/events");
});

app.get("/events/:id/checkin", requireRole("ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: {
      registrations: {
        where: { cancelledAt: null },
        include: { user: true },
        orderBy: { createdAt: "asc" },
      },
      checkIns: true,
      owner: true,
    },
  });
  if (!event) return res.status(404).render("misc/404");
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id){
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect(`/events/${event.id}`);
  }

  const checkedSet = new Set(event.checkIns.map((c) => c.userId));
  res.render("events/checkin", { event, checkedSet });
});

app.get("/events/:id/checkin/data", requireRole("ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: {
      registrations: { where: { cancelledAt: null }, select: { userId: true } },
      checkIns: { select: { userId: true } },
    },
  });
  if (!event) return res.status(404).json({ ok: false });
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id);
  return res.json({ ok: true, checked: event.checkIns.map((c) => c.userId) });
});

app.post("/events/:id/checkin/:userId", requireRole("ORGANIZER"), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) return res.status(404).render("misc/404");
  if (req.session.user.role !== "ORGANIZER" || event.ownerId !== req.session.user.id) {
    req.session.flash = { type: "error", message: "สิทธิ์ไม่เพียงพอ" };
    return res.redirect(`/events/${event.id}`);
  }

  try {
    await prisma.checkIn.create({
      data: { eventId: event.id, userId: req.params.userId, byUserId: req.session.user.id },
    });
    req.session.flash = { type: "success", message: "เช็กชื่อแล้ว" };
  } catch {
    req.session.flash = { type: "error", message: "เช็กชื่อไว้แล้ว" };
  }
  return res.redirect(`/events/${event.id}/checkin`);
});

app.get("/reports", requireRole("ADMIN"), async (req, res) => {
  const where = req.session.user.role === "ADMIN" ? {} : { ownerId: req.session.user.id };
  const events = await prisma.event.findMany({
    where,
    orderBy: { startsAt: "desc" },
    include: { _count: { select: { registrations: true, checkIns: true } } },
  });
  res.render("reports/index", { events });
});

app.use((req, res) => res.status(404).render("misc/404"));

const port = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`EventSystem running on http://localhost:${port}`);
});

