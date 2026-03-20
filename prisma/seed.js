require("dotenv/config");

const bcrypt = require("bcrypt");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");

const adapter = new PrismaBetterSqlite3({ url: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function upsertUser({ email, password, displayName, role }) {
  const passwordHash = await bcrypt.hash(password, 10);
  return prisma.user.upsert({
    where: { email },
    update: { passwordHash, displayName, role },
    create: { email, passwordHash, displayName, role },
  });
}

async function main() {
  const admin = await upsertUser({
    email: "admin@local",
    password: "admin1234",
    displayName: "Admin",
    role: "ADMIN",
  });

  const organizer = await upsertUser({
    email: "org@local",
    password: "org1234",
    displayName: "Organizer",
    role: "ORGANIZER",
  });

  const attendee = await upsertUser({
    email: "user@local",
    password: "user1234",
    displayName: "Attendee",
    role: "ATTENDEE",
  });

  const now = new Date();
  const existing = await prisma.event.findFirst({ where: { title: "กิจกรรมตัวอย่าง" } });
  if (!existing) {
    await prisma.event.create({
      data: {
        title: "กิจกรรมตัวอย่าง",
        description: "กิจกรรมสำหรับทดสอบระบบ: สมัครเข้าร่วม, จำกัดจำนวน, และเช็กชื่อ",
        location: "ห้องประชุม A",
        startsAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        endsAt: new Date(now.getTime() + 25 * 60 * 60 * 1000),
        capacity: 50,
        registrationCut: new Date(now.getTime() + 23 * 60 * 60 * 1000),
        isPublished: true,
        status: "APPROVED",
        approvedAt: new Date(),
        approvedById: admin.id,
        ownerId: organizer.id,
        registrations: {
          create: [{ userId: attendee.id }],
        },
      },
    });
  }

  const pending = await prisma.event.findFirst({ where: { title: "กิจกรรมรออนุมัติ" } });
  if (!pending) {
    await prisma.event.create({
      data: {
        title: "กิจกรรมรออนุมัติ",
        description: "ตัวอย่างกิจกรรมที่สร้างโดย Organizer และรอการอนุมัติ",
        location: "อาคารเรียนรวม",
        startsAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
        capacity: 120,
        isPublished: true,
        status: "PENDING",
        ownerId: organizer.id,
      },
    });
  }

  const rejected = await prisma.event.findFirst({ where: { title: "กิจกรรมถูกปฏิเสธ" } });
  if (!rejected) {
    await prisma.event.create({
      data: {
        title: "กิจกรรมถูกปฏิเสธ",
        description: "ตัวอย่างกิจกรรมที่ถูกปฏิเสธ (จะแสดงให้เจ้าของเห็น แต่ผู้ใช้ทั่วไปไม่เห็น)",
        location: "ออนไลน์",
        startsAt: new Date(now.getTime() + 72 * 60 * 60 * 1000),
        isPublished: true,
        status: "REJECTED",
        rejectedReason: "ข้อมูลไม่ครบถ้วน",
        approvedById: admin.id,
        ownerId: organizer.id,
      },
    });
  }

  // eslint-disable-next-line no-console
  console.log("Seed complete:", { admin: admin.email, organizer: organizer.email, attendee: attendee.email });
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

