# Event Management System (Node.js + SQLite)

ฟีเจอร์หลัก
- สร้างกิจกรรม (กำหนดวันเวลา/สถานที่/จำนวนรับสมัคร/ปิดรับสมัคร)
- สมัครเข้าร่วม + ยกเลิกการสมัคร
- เช็กชื่อผู้เข้าร่วม (สำหรับผู้จัด)
- รายงานสรุปผล + Dashboard

## Tech
- Node.js (Express) + EJS (Server-rendered UI)
- Prisma ORM + SQLite
- Session auth (email/password)

## วิธีรัน (Windows / PowerShell)

ติดตั้งแพ็กเกจ:
```bash
npm i
```

สร้างตารางฐานข้อมูล:
```bash
npx prisma migrate dev --name init
```

ใส่ข้อมูลตัวอย่าง:
```bash
npx prisma db seed
```

รันระบบ:
```bash
npm run dev
```

เปิดที่ `http://localhost:3000`

## บัญชีตัวอย่าง (seed)
- Admin: `admin@local` / `admin1234`
- Organizer: `org@local` / `org1234`
- Attendee: `user@local` / `user1234`

## ไฟล์สำคัญ
- `src/server.js` ตัวเว็บ/route ทั้งหมด
- `prisma/schema.prisma` โครงสร้างฐานข้อมูล
- `prisma/seed.js` seed ข้อมูลตัวอย่าง

