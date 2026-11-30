# Member

ระบบสมาชิกและร้านค้าดิจิทัลสำหรับแอพพรีเมียม เติมเกม และฟอนต์ พัฒนาด้วย React + Vite, Cloudflare Workers และ Cloudflare D1

## ฟีเจอร์

- Google OAuth เท่านั้น: สมัคร/เข้าสู่ระบบด้วย Google, ดึงชื่อ อีเมล และรูปโปรไฟล์; แก้ไขชื่อได้ในระบบ
- สมาชิก: Dashboard, ประวัติคำสั่งซื้อ, สินค้าของฉัน/สถานะส่งมอบ, แจ้งเตือนในเว็บและอีเมล, คะแนน, VIP
- ร้านค้า: หมวดแอพพรีเมียม/เติมเกม/ฟอนต์, ราคาปลีกและตัวแทน, สต็อกและ Auto Delivery
- ตัวแทน: สมัครและรออนุมัติ, เครดิต, ราคาตัวแทน, สรุปยอดขาย
- หลังบ้าน: ภาพรวม, จัดการออเดอร์/สมาชิก/สินค้า, เปลี่ยนสถานะ, ส่งมอบ, รายงานกิจกรรม
- ฟังก์ชันเสริมที่รวมในฐานข้อมูล/API: คูปอง, คะแนนสะสม, VIP, รีวิว, Affiliate, Flash Sale, Ticket, คืนเงิน/เคลม, Activity Log, Auto Delivery, ติดตามสถานะ, แยกออเดอร์, แจ้งเตือนออเดอร์ค้าง

## Cloudflare resources

- D1 database: member-system-db
- Database ID: eceedc93-5a3b-48f5-a657-6d2f6d2b15b6
- Region hint: APAC
- Worker name: member

สคีมาถูกสร้างใน D1 แล้วในบัญชี Cloudflare ที่เชื่อมต่ออยู่ และมีไฟล์ migration ในโฟลเดอร์ migrations สำหรับการติดตั้งซ้ำ

## การตั้งค่า Google Login

1. สร้าง OAuth 2.0 Client แบบ Web application ใน Google Cloud Console
2. ตั้ง Authorized redirect URI เป็น https://YOUR-WORKER-DOMAIN/api/auth/google/callback
3. กำหนดค่า Google Client ID ใน wrangler.jsonc หรือ Cloudflare Worker variable
4. เก็บ Client Secret เป็น Worker secret ห้าม commit ลง Git:
   - npx wrangler secret put GOOGLE_CLIENT_SECRET
5. เพิ่มอีเมลผู้ดูแลระบบใน secret ADMIN_EMAILS (คั่นหลายอีเมลด้วย comma):
   - npx wrangler secret put ADMIN_EMAILS
6. ตรวจสอบว่า GOOGLE_REDIRECT_URI ตรงกับ redirect URI ใน Google Console ทุกตัวอักษร

ระบบยืนยัน ID token ฝั่ง Worker พร้อมตรวจ state, nonce, PKCE, issuer, audience และ email_verified โดยเก็บ session token แบบ hash ไว้ใน D1

## การตั้งค่าอีเมล

Worker มี Cloudflare Email Sending binding ชื่อ EMAIL และจะบันทึกสถานะการส่งลง email_logs หากยังไม่ตั้งค่าหรือยังไม่ยืนยันโดเมน ระบบจะบันทึกเป็น not_configured/failed แทนการแอบอ้างว่าส่งสำเร็จ

ก่อนใช้งานจริง:
1. เปิด Email Sending และ onboard/verify โดเมนผู้ส่งใน Cloudflare
2. ตั้ง EMAIL_FROM เป็นอีเมลบนโดเมนที่ผ่านการยืนยัน
3. เปิดใช้ binding EMAIL ใน Worker
4. ตั้งค่า SPF/DKIM/DMARC ตามหน้าตั้งค่าโดเมนของ Cloudflare

ใช้สำหรับอีเมลธุรกรรมเท่านั้น เช่น แจ้งชำระเงิน, เริ่มดำเนินการ, เติมเกมสำเร็จ, ดึงเมลเรียบร้อย, ส่งมอบสินค้า และคืนเงิน

## ติดตั้งและรัน

ต้องใช้ Node.js รุ่น LTS ที่รองรับ Vite ปัจจุบัน

1. ติดตั้ง dependencies: npm install
2. ตั้งค่า Google OAuth variables/secrets
3. รัน local: npm run dev
4. ตรวจสอบ type: npm run typecheck
5. Build: npm run build
6. Deploy: npm run deploy

หากต้องการติดตั้ง migration ใน D1 ใหม่:
- Local: npm run db:apply:local
- Remote: npm run db:apply:remote

## ความปลอดภัยและข้อจำกัดที่ต้องตั้งค่าก่อนขายจริง

- กำหนด ADMIN_EMAILS ก่อนเข้าสู่ระบบครั้งแรก เพื่อให้บัญชี Google ของผู้ดูแลได้รับ role admin
- Google login ต้องใช้ client ID, client secret และ redirect URI ของโดเมนจริง
- อีเมลยังส่งจริงไม่ได้จนกว่าจะ verify sender domain และตั้ง EMAIL_FROM
- Payment gateway ยังเป็น manual transfer scaffold; ต้องเชื่อม gateway ของร้านก่อนอนุมัติยอดชำระอัตโนมัติ
- Auto Delivery รองรับ URL ดาวน์โหลด/License ที่แอดมินนำเข้าสต็อกไว้; การเติมเกมอัตโนมัติจริงต้องเชื่อม API ผู้ให้บริการที่ร้านมีสิทธิ์ใช้งาน
- การรับชำระ, การเติมเครดิต/ถอนเงิน และการคืนเงินจริงควรผ่านการตรวจสอบและบันทึก ledger ก่อนเปลี่ยนสถานะ
- อัปโหลดไฟล์แนบ/ไฟล์ฟอนต์ใน production ควรเพิ่ม R2 bucket และ signed download URL

## UI

- โทนฟ้าพาสเทลและครีม
- ใช้ Noto Sans Thai + Plus Jakarta Sans
- ใช้ไอคอน Lucide ไม่มี emoji sticker
- เมนูหลักด้านล่าง
- Modal ตรงกลางหน้าจอแบบ custom ไม่ใช้ SweetAlert2
