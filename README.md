# Member

ระบบสมาชิกและร้านค้าดิจิทัลสำหรับแอปพรีเมียม เติมเกม และฟอนต์ พัฒนาด้วย React + Vite + TypeScript, Cloudflare Workers และ Cloudflare D1

## ความสามารถของระบบ

### หน้าสมาชิก / หน้าร้าน
- สมัครและเข้าสู่ระบบด้วย Google OAuth เท่านั้น
- ดึงชื่อ อีเมล และรูปโปรไฟล์จาก Google; เปลี่ยนชื่อที่แสดงได้โดยไม่เปลี่ยนอีเมลบัญชี
- หน้าร้านแยกแอปพรีเมียม / เติมเกม / ฟอนต์
- ตะกร้าสินค้า, คูปองส่วนลด, ราคา Flash Sale และส่วนลด VIP
- ใช้คะแนนสะสมเป็นส่วนลดตอน checkout (ค่าเริ่มต้น 100 คะแนน = 10 บาท)
- ประวัติคำสั่งซื้อและหน้าติดตาม Timeline ที่รีเฟรชทุก 5 วินาที
- คลังสินค้าดิจิทัลและรายการส่งมอบ
- การแจ้งเตือนในระบบและอีเมลธุรกรรม
- รีวิวสินค้าเฉพาะสมาชิกที่ซื้อและชำระเงินแล้ว; แอดมินอนุมัติก่อนเผยแพร่
- Ticket พร้อมข้อความสนทนาและตอบกลับ

### สมาชิก VIP / ตัวแทน / Affiliate
- VIP 4 ระดับ: Bronze, Silver, Gold, Platinum; คำนวณจากยอดซื้อสะสม
- ส่วนลดและตัวคูณคะแนนตามระดับ VIP
- สมัครตัวแทนและรอแอดมินอนุมัติ, ราคาตัวแทน, Wallet และ checkout ด้วยเครดิตตัวแทน
- ระบบ Affiliate มี referral link, cookie attribution, สถิติผู้เข้าชม และค่าคอมมิชชัน
- แอดมินตรวจสอบ / อนุมัติ / บันทึกการจ่ายค่าคอมมิชชันได้

### หลังบ้าน
- Dashboard และรายงานยอดขาย
- จัดการสมาชิก สินค้า สต็อก License และคำสั่งซื้อ
- แยกออเดอร์ตามแอป / เติมเกม / ฟอนต์ / สินค้าหลายประเภท
- ตรวจสอบการชำระเงินและเปลี่ยนสถานะงาน
- จัดการคูปอง, Flash Sale, รีวิว, Ticket, คืนเงิน / เคลม, Affiliate
- Activity Log และประวัติธุรกรรม
- Auto Delivery ผ่าน HTTPS download URL หรือ License stock
- แจ้งเตือนออเดอร์ค้างเกินเวลา และแจ้งเตือนเมื่อ Auto Delivery ทำงานไม่สำเร็จ
- เมนูหลักใช้ Bottom Navigation; Dialog แบบกำหนดเองแสดงกลางหน้าจอ

## สถานะ Auto Delivery และการชำระเงิน

Auto Delivery จะเริ่มหลังระบบยืนยันสถานะชำระเงินเป็น paid:
- สินค้าดิจิทัลแบบ auto ที่มี URL HTTPS จะถูกส่งเป็นลิงก์ดาวน์โหลด
- สินค้าแบบ License จะจ่าย License ที่เตรียมไว้ใน D1 ตามจำนวนที่สั่ง
- ถ้า License ไม่พอหรือ URL ไม่ถูกต้อง จะไม่ปิดออเดอร์ว่าเสร็จ; จะสร้าง failed delivery job และแจ้งเตือนแอดมิน
- สินค้าแบบ API ยังต้องเชื่อมผู้ให้บริการที่ได้รับอนุญาตก่อนใช้งานอัตโนมัติ
- ออเดอร์ที่มีสินค้าหลายรูปแบบอาจต้องให้แอดมินตรวจสอบและส่งมอบส่วนที่เหลือ

การติดตามสถานะออเดอร์ดึงข้อมูลคำสั่งซื้อ / รายการสินค้า / event timeline / delivery job จาก Worker API และรีเฟรชทุก 5 วินาทีในหน้าติดตาม

## Cloudflare resources

- Worker: `member`
- D1 database: `member-system-db`
- D1 binding: `DB`
- Email binding: `EMAIL`
- Cron: ทุก 5 นาทีสำหรับตรวจออเดอร์ที่ค้าง

ไฟล์ schema หลักอยู่ที่ `migrations/0001_initial.sql` ส่วน D1 ที่เชื่อมต่อใน Cloudflare มีการสร้าง schema ไว้แล้ว

## ตั้งค่า Google Login

1. สร้าง OAuth 2.0 Client แบบ Web application ใน Google Cloud Console
2. ตั้ง Authorized redirect URI ให้ตรงกับ `GOOGLE_REDIRECT_URI` ของ Worker:
   `https://YOUR-WORKER-DOMAIN/api/auth/google/callback`
3. ตั้ง Google Client ID เป็น Worker variable ชื่อ `GOOGLE_CLIENT_ID`
4. เก็บ Client Secret เป็น Worker secret ห้าม commit ลง Git:
   `npx wrangler secret put GOOGLE_CLIENT_SECRET`
5. กำหนดอีเมลผู้ดูแลระบบ:
   `npx wrangler secret put ADMIN_EMAILS`
   ใส่หลายอีเมลได้โดยคั่นด้วย comma
6. ตรวจสอบว่าอีเมล Google ที่ใช้ดูแลระบบอยู่ใน `ADMIN_EMAILS` ก่อนสมัคร / เข้าสู่ระบบครั้งแรก

Worker ตรวจ state, nonce, PKCE, issuer, audience และ `email_verified` และเก็บ session token แบบ hash ใน D1

## ตั้งค่าอีเมล

ก่อนส่งอีเมลจริง:
1. เปิด Email Sending และ verify โดเมนผู้ส่งใน Cloudflare
2. ตั้ง Worker variable `EMAIL_FROM` เป็นอีเมลบนโดเมนที่ยืนยันแล้ว
3. เปิดใช้งาน binding `EMAIL`
4. ตั้ง SPF / DKIM / DMARC ตามคำแนะนำใน Cloudflare

หากยังไม่ตั้งค่า ระบบจะบันทึก `not_configured` หรือ `failed` ใน `email_logs` ไม่แสดงว่าส่งสำเร็จโดยไม่มีหลักฐานจาก provider

## ตั้งค่าและรันโปรเจกต์

ต้องใช้ Node.js LTS รุ่นที่รองรับ Vite 7 และ Wrangler 4

```bash
npm install
npm run dev
npm run typecheck
npm run build
npm run deploy
```

ติดตั้ง migration:
```bash
npm run db:apply:local
npm run db:apply:remote
```

GitHub Actions ที่ `.github/workflows/ci.yml` จะรัน typecheck และ production build เมื่อ push ไป `main` หรือเปิด Pull Request

## ข้อจำกัด / งานเชื่อมต่อก่อนเปิดขายจริง

- Google OAuth ยังต้องตั้ง `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, redirect URI และ `ADMIN_EMAILS` ใน Cloudflare
- อีเมลจริงต้อง verify sender domain และตั้ง `EMAIL_FROM`
- การชำระเงินปกติปัจจุบันเป็น manual transfer workflow; ต้องเชื่อม Payment Gateway และตรวจ webhook/signature ก่อนยืนยันอัตโนมัติ
- การเติมเกมอัตโนมัติต้องเชื่อม API ของผู้ให้บริการที่ร้านมีสิทธิ์ใช้งาน
- Auto Delivery รองรับ HTTPS download URL และ License stock ที่แอดมินนำเข้าไว้ก่อน
- การเติม Wallet, ถอนเงิน, คืนเงินจริง และ Affiliate payout ต้องเชื่อมกระบวนการรับ-จ่ายเงินจริงและ reconciliation ที่เชื่อถือได้
- การอัปโหลดไฟล์ฟอนต์/ไฟล์แนบ production ควรเก็บใน Cloudflare R2 และใช้ signed URL ที่มีอายุจำกัด
- ก่อนใช้งานจริงต้องตั้งผู้ดูแลระบบ, ตรวจสิทธิ์, ทดสอบ webhook, ทดสอบอีเมล และทดสอบ flow ซื้อ/คืนเงินใน staging

## UI

- โทนฟ้าพาสเทลและครีม
- Noto Sans Thai + Plus Jakarta Sans (ไม่ใช้ TH Sarabun PSK)
- Lucide icons; ไม่ใช้ sticker emoji
- Bottom Navigation
- Custom centered modal; ไม่ใช้ SweetAlert2
