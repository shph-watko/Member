import { createRemoteJWKSet, jwtVerify } from "jose";

interface User {
  id: string; google_sub: string; email: string; name: string; avatar_url: string | null;
  role: string; member_tier: string; points_balance: number; status: string;
}
interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
  ADMIN_EMAILS?: string;
  EMAIL_FROM?: string;
  EMAIL?: { send(message: { to: string; from: string; subject: string; text: string; html?: string }): Promise<{ messageId: string }> };
}
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const SESSION_COOKIE = "member_session";
const FLOW_COOKIE = "member_google_flow";
const DAY = 86400;

const json = (data: unknown, status = 200, headers: HeadersInit = {}) => {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
};
const fail = (message: string, status = 400) => json({ ok: false, error: message }, status);
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const randomToken = () => { const bytes = new Uint8Array(32); crypto.getRandomValues(bytes); return b64url(bytes); };
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return b64url(new Uint8Array(digest));
}
function cookie(req: Request, name: string) {
  const source = req.headers.get("cookie") || "";
  const item = source.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}
function cookieHeader(req: Request, name: string, value: string, maxAge: number) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return name + "=" + encodeURIComponent(value) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + secure;
}
function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c] || c));
}
async function getUser(req: Request, env: Env): Promise<User | null> {
  const token = cookie(req, SESSION_COOKIE);
  if (!token) return null;
  const hash = await sha256(token);
  return env.DB.prepare(
    "SELECT u.id,u.google_sub,u.email,u.name,u.avatar_url,u.role,u.member_tier,u.points_balance,u.status " +
    "FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > datetime('now') AND u.status='active' LIMIT 1"
  ).bind(hash).first<User>();
}
function isAdmin(user: User | null) { return !!user && (user.role === "admin" || user.role === "super_admin"); }
async function logActivity(env: Env, actor: User | null, action: string, entityType: string, entityId: string | null, summary: string) {
  await env.DB.prepare(
    "INSERT INTO activity_logs(id,actor_id,actor_name,action,entity_type,entity_id,summary) VALUES(?,?,?,?,?,?,?)"
  ).bind(id(), actor?.id || null, actor?.name || "System", action, entityType, entityId, summary).run();
}
async function sendEmail(env: Env, userId: string | null, to: string, subject: string, text: string, templateKey: string) {
  const logId = id();
  if (!env.EMAIL || !env.EMAIL_FROM) {
    await env.DB.prepare("INSERT INTO email_logs(id,user_id,recipient,subject,template_key,status,error_message) VALUES(?,?,?,?,?,'not_configured','Configure EMAIL binding and EMAIL_FROM')").bind(logId,userId,to,subject,templateKey).run();
    return;
  }
  try {
    const html = "<div style='font-family:Arial,sans-serif;color:#26384a;line-height:1.7;max-width:600px;margin:auto;padding:24px'><h2 style='color:#4c91c8'>Member Digital Store</h2><p>" + htmlEscape(text).replace(/\n/g,"<br>") + "</p><hr><small>อีเมลอัตโนมัติจากระบบ Member</small></div>";
    const result = await env.EMAIL.send({ to, from: env.EMAIL_FROM, subject, text, html });
    await env.DB.prepare("INSERT INTO email_logs(id,user_id,recipient,subject,template_key,status,provider_id) VALUES(?,?,?,?,?,'sent',?)").bind(logId,userId,to,subject,templateKey,result.messageId).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email error";
    await env.DB.prepare("INSERT INTO email_logs(id,user_id,recipient,subject,template_key,status,error_message) VALUES(?,?,?,?,?,'failed',?)").bind(logId,userId,to,subject,templateKey,message).run();
  }
}
async function notify(env: Env, userId: string | null, title: string, body: string, type = "info", link: string | null = null, email = false) {
  await env.DB.prepare("INSERT INTO notifications(id,user_id,title,body,type,link) VALUES(?,?,?,?,?,?)")
    .bind(id(),userId,title,body,type,link).run();
  if (email && userId) {
    const user = await env.DB.prepare("SELECT id,email FROM users WHERE id=?").bind(userId).first<{id:string;email:string}>();
    if (user) await sendEmail(env,user.id,user.email,title,body,"order-status");
  }
}
async function requireUser(req: Request, env: Env) {
  const user = await getUser(req, env);
  return user;
}
function originAllowed(req: Request) {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin;
}
async function bodyJson(req: Request): Promise<Record<string, unknown>> {
  try { return await req.json() as Record<string, unknown>; } catch { return {}; }
}
async function googleStart(req: Request, env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) return fail("ยังไม่ได้ตั้งค่า Google OAuth ใน Cloudflare Worker", 503);
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken();
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return new Response(null, { status: 302, headers: {
    location: url.toString(),
    "set-cookie": cookieHeader(req,FLOW_COOKIE,[state,nonce,verifier].join("."),600),
    "cache-control":"no-store"
  }});
}
async function googleDiagnostic(env: Env) {
  const report: Record<string, unknown> = {
    hasClientId: !!env.GOOGLE_CLIENT_ID,
    hasClientSecret: !!env.GOOGLE_CLIENT_SECRET,
    hasRedirectUri: !!env.GOOGLE_REDIRECT_URI,
    clientIdFormat: !!env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com"),
    callbackUri: env.GOOGLE_REDIRECT_URI || "(missing)"
  };
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
    report.googleStatus = "not tested";
    report.result = "missing_worker_secret";
  } else {
    try {
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id",env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri",env.GOOGLE_REDIRECT_URI);
      authUrl.searchParams.set("response_type","code");
      authUrl.searchParams.set("scope","openid email profile");
      authUrl.searchParams.set("state",randomToken());
      authUrl.searchParams.set("nonce",randomToken());
      const verifier = randomToken();
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))));
      authUrl.searchParams.set("code_challenge",challenge);
      authUrl.searchParams.set("code_challenge_method","S256");
      authUrl.searchParams.set("prompt","select_account");
      const googleResponse = await fetch(authUrl.toString(),{redirect:"manual",headers:{accept:"text/html"}});
      const googleLocation = googleResponse.headers.get("location");
      const html = await googleResponse.text();
      const lower = html.toLowerCase();
      const knownErrors = ["redirect_uri_mismatch","invalid_client","invalid_request","unauthorized_client","access_denied"];
      const hint = knownErrors.find(x=>lower.includes(x)) || null;
      report.googleStatus = googleResponse.status;
      report.googleRedirectHost = googleLocation ? new URL(googleLocation,authUrl).host : null;
      report.googleErrorHint = hint;
      report.result = hint || (googleResponse.status >= 200 && googleResponse.status < 400 ? "google_replied" : "google_rejected_request");
    } catch (error) {
      report.googleStatus = "network_error";
      report.googleErrorHint = error instanceof Error ? error.message.slice(0,180) : "Google request failed";
      report.result = "network_error";
    }
  }
  console.log("MEMBER_OAUTH_DIAGNOSTIC",JSON.stringify(report));
  const rows = Object.entries(report).map(([key,value]) =>
    "<tr><th>" + htmlEscape(key) + "</th><td>" + htmlEscape(String(value)) + "</td></tr>"
  ).join("");
  const body = "<!doctype html><html lang='th'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Member OAuth Check</title><style>body{font-family:system-ui,sans-serif;background:#f4f7fa;color:#24394b;padding:24px;margin:0}.card{max-width:680px;margin:4vh auto;background:white;border:1px solid #dce7ef;border-radius:20px;padding:24px;box-shadow:0 12px 36px #18364a12}h1{font-size:22px}p{color:#647b8e}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:11px 8px;border-bottom:1px solid #edf1f4;font-size:13px;word-break:break-word}th{width:42%;color:#5e7d97}a{display:inline-block;margin-top:20px;padding:12px 18px;border-radius:12px;background:#78a9d1;color:white;text-decoration:none;font-weight:700}</style><main class='card'><h1>Member — ตรวจสอบ Google Login</h1><p>หน้านี้มาจาก Cloudflare Worker โดยตรง ไม่ใช่หน้า Login ของร้าน</p><table>" + rows + "</table><a href='/api/auth/google'>ทดลองเข้าสู่ระบบด้วย Google</a></main></html>";
  return new Response(body,{status:200,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store, max-age=0"}});
}

async function googleCallback(req: Request, env: Env) {
  const url = new URL(req.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const parts = (cookie(req,FLOW_COOKIE) || "").split(".");
  const clearFlow = cookieHeader(req,FLOW_COOKIE,"",0);
  if (!code || !state || parts.length !== 3 || state !== parts[0]) return new Response("Google sign-in verification failed. Please try again.", { status: 400, headers: { "set-cookie": clearFlow } });
  try {
    const form = new URLSearchParams();
    form.set("code",code);
    form.set("client_id",env.GOOGLE_CLIENT_ID);
    form.set("client_secret",env.GOOGLE_CLIENT_SECRET);
    form.set("redirect_uri",env.GOOGLE_REDIRECT_URI);
    form.set("grant_type","authorization_code");
    form.set("code_verifier",parts[2]);
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:form});
    if (!tokenResponse.ok) throw new Error("Google token exchange failed");
    const tokenData = await tokenResponse.json() as { id_token?: string };
    if (!tokenData.id_token) throw new Error("Google did not return an ID token");
    const verified = await jwtVerify(tokenData.id_token,GOOGLE_JWKS,{
      issuer:["https://accounts.google.com","accounts.google.com"],
      audience:env.GOOGLE_CLIENT_ID
    });
    const claims = verified.payload;
    if (claims.nonce !== parts[1]) throw new Error("Google sign-in nonce mismatch");
    const sub = String(claims.sub || "");
    const email = String(claims.email || "").toLowerCase();
    const name = String(claims.name || email.split("@")[0] || "Member");
    const avatar = typeof claims.picture === "string" ? claims.picture : null;
    if (!sub || !email || claims.email_verified !== true) throw new Error("Google account email is not verified");
    const userId = id();
    await env.DB.prepare(
      "INSERT INTO users(id,google_sub,email,email_verified,name,avatar_url,last_login_at) VALUES(?,?,?,1,?,?,?) " +
      "ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,email_verified=1,avatar_url=excluded.avatar_url,last_login_at=excluded.last_login_at,updated_at=datetime('now')"
    ).bind(userId,sub,email,name,avatar,now()).run();
    const user = await env.DB.prepare("SELECT id,name,email,role FROM users WHERE google_sub=?").bind(sub).first<{id:string;name:string;email:string;role:string}>();
    if (!user) throw new Error("Unable to create member profile");
    const adminEmails = (env.ADMIN_EMAILS || "").split(",").map(v=>v.trim().toLowerCase()).filter(Boolean);
    if (adminEmails.includes(email)) await env.DB.prepare("UPDATE users SET role='admin',updated_at=datetime('now') WHERE id=?").bind(user.id).run();
    const sessionToken = randomToken();
    await env.DB.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,datetime('now','+7 days'))")
      .bind(id(),user.id,await sha256(sessionToken)).run();
    await logActivity(env,{id:user.id,name:user.name} as User,"login","user",user.id,"เข้าสู่ระบบด้วย Google");
    const headers = new Headers({ location:"/", "cache-control":"no-store" });
    headers.append("set-cookie",clearFlow);
    headers.append("set-cookie",cookieHeader(req,SESSION_COOKIE,sessionToken,7*DAY));
    return new Response(null,{status:302,headers});
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to verify Google account";
    return new Response("Sign-in failed: " + message, { status: 400, headers: { "set-cookie": clearFlow } });
  }
}

async function createOrder(req: Request, env: Env, user: User) {
  const data = await bodyJson(req);
  const items = Array.isArray(data.items) ? data.items.slice(0,20) as Array<{productId?:string;quantity?:number;note?:string}> : [];
  if (!items.length) return fail("กรุณาเลือกสินค้าอย่างน้อย 1 รายการ");

  type ProductRow = {id:string;name:string;category:string;price:number;reseller_price:number;stock:number|null;delivery_type:string};
  type PreparedItem = {product:ProductRow;qty:number;unit:number;note:string;saleItemId:string|null};
  const prepared: PreparedItem[] = [];
  let subtotal = 0;

  for (const item of items) {
    const product = await env.DB.prepare(
      "SELECT id,name,category,price,reseller_price,stock,delivery_type FROM products WHERE id=? AND is_active=1"
    ).bind(item.productId || "").first<ProductRow>();
    const qty = Math.max(1,Math.min(20,Number(item.quantity)||1));
    if (!product) return fail("มีสินค้าบางรายการไม่พร้อมจำหน่าย",409);
    if (product.stock !== null && product.stock < qty) return fail("สินค้า " + product.name + " มีสต็อกไม่เพียงพอ",409);

    const basePrice = user.role === "reseller" && product.reseller_price > 0 ? product.reseller_price : product.price;
    const sale = await env.DB.prepare(
      "SELECT fsi.id,fsi.sale_price FROM flash_sale_items fsi JOIN flash_sales fs ON fs.id=fsi.flash_sale_id " +
      "WHERE fsi.product_id=? AND fs.status IN ('scheduled','active') AND fs.starts_at<=datetime('now') " +
      "AND fs.ends_at>=datetime('now') AND (fsi.quota IS NULL OR fsi.sold_count<fsi.quota) " +
      "ORDER BY fsi.sale_price ASC LIMIT 1"
    ).bind(product.id).first<{id:string;sale_price:number}>();
    const unit = sale ? Math.min(basePrice,sale.sale_price) : basePrice;
    subtotal += unit * qty;
    prepared.push({product,qty,unit,note:String(item.note||"").slice(0,500),saleItemId:sale?.id||null});
  }

  const vipTier = user.role==="reseller" ? null : await env.DB.prepare(
    "SELECT discount_percent FROM vip_tiers WHERE name=?"
  ).bind(user.member_tier).first<{discount_percent:number}>();
  const vipDiscount = Math.min(subtotal,Math.floor(subtotal * Math.max(0,Math.min(50,vipTier?.discount_percent||0)) / 100));
  let discount = vipDiscount;
  let couponDiscount = 0;
  let couponId: string | null = null;
  if (typeof data.couponCode === "string" && data.couponCode.trim()) {
    const coupon = await env.DB.prepare(
      "SELECT * FROM coupons WHERE code=? COLLATE NOCASE AND is_active=1 AND (starts_at IS NULL OR starts_at<=datetime('now')) AND (ends_at IS NULL OR ends_at>=datetime('now'))"
    ).bind(data.couponCode.trim()).first<{id:string;discount_type:string;discount_value:number;min_order_amount:number;max_discount:number|null;usage_limit:number|null;used_count:number;per_user_limit:number}>();
    if (!coupon || subtotal < coupon.min_order_amount || (coupon.usage_limit !== null && coupon.used_count >= coupon.usage_limit)) return fail("คูปองไม่ถูกต้องหรือไม่เข้าเงื่อนไข",422);
    const used = await env.DB.prepare("SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id=? AND user_id=?").bind(coupon.id,user.id).first<{total:number}>();
    if ((used?.total || 0) >= coupon.per_user_limit) return fail("คุณใช้คูปองนี้ครบสิทธิ์แล้ว",422);
    const discountedSubtotal = Math.max(0,subtotal-vipDiscount);
    couponDiscount = coupon.discount_type === "percent" ? Math.floor(discountedSubtotal * coupon.discount_value / 100) : coupon.discount_value;
    if (coupon.max_discount !== null) couponDiscount = Math.min(couponDiscount,coupon.max_discount);
    couponDiscount = Math.min(couponDiscount,discountedSubtotal);
    discount += couponDiscount;
    couponId = coupon.id;
  }

  const affiliateCode = cookie(req,"member_affiliate");
  const affiliate = affiliateCode ? await env.DB.prepare(
    "SELECT id,user_id FROM affiliate_profiles WHERE referral_code=? AND status='active'"
  ).bind(affiliateCode).first<{id:string;user_id:string}>() : null;
  const validAffiliate = affiliate && affiliate.user_id!==user.id ? affiliate : null;
  const requestedPoints = Math.max(0,Math.floor(Number(data.pointsToUse)||0));
  if (requestedPoints > user.points_balance) return fail("คะแนนสะสมไม่เพียงพอ",409);
  const pointsUsed = Math.min(requestedPoints,Math.floor(Math.max(0,subtotal-discount)/10));
  const pointsDiscount = pointsUsed * 10;
  discount += pointsDiscount;

  const reservedStocks: Array<{productId:string;quantity:number}> = [];
  const reservedSales: Array<{saleItemId:string;quantity:number}> = [];
  const payWithWallet = user.role==="reseller" && data.paymentMethod==="reseller_wallet";
  let walletReserved = false;
  let pointsReserved = 0;
  const rollbackReservations = async () => {
    for (const row of reservedSales) {
      await env.DB.prepare("UPDATE flash_sale_items SET sold_count=MAX(0,sold_count-?) WHERE id=?")
        .bind(row.quantity,row.saleItemId).run();
    }
    for (const row of reservedStocks) {
      await env.DB.prepare("UPDATE products SET stock=stock+? WHERE id=?")
        .bind(row.quantity,row.productId).run();
    }
    if (walletReserved) {
      await env.DB.prepare("UPDATE reseller_wallets SET balance=balance+?,updated_at=datetime('now') WHERE user_id=?")
        .bind(Math.max(0,Math.floor((subtotal-discount))),user.id).run();
      walletReserved = false;
    }
    if (pointsReserved>0) {
      await env.DB.prepare("UPDATE users SET points_balance=points_balance+?,updated_at=datetime('now') WHERE id=?")
        .bind(pointsReserved,user.id).run();
      pointsReserved = 0;
    }
  };

  for (const item of prepared) {
    if (item.saleItemId) {
      const reserved = await env.DB.prepare(
        "UPDATE flash_sale_items SET sold_count=sold_count+? WHERE id=? AND (quota IS NULL OR sold_count+?<=quota)"
      ).bind(item.qty,item.saleItemId,item.qty).run();
      if ((reserved.meta?.changes||0) !== 1) {
        await rollbackReservations();
        return fail("โควตา Flash Sale เต็มแล้ว กรุณาตรวจสอบราคาอีกครั้ง",409);
      }
      reservedSales.push({saleItemId:item.saleItemId,quantity:item.qty});
    }
    if (item.product.stock !== null) {
      const reserved = await env.DB.prepare("UPDATE products SET stock=stock-? WHERE id=? AND stock>=?")
        .bind(item.qty,item.product.id,item.qty).run();
      if ((reserved.meta?.changes||0) !== 1) {
        await rollbackReservations();
        return fail("สินค้า " + item.product.name + " มีสต็อกไม่เพียงพอแล้ว",409);
      }
      reservedStocks.push({productId:item.product.id,quantity:item.qty});
    }
  }

  const orderId = id();
  const orderNumber = "MB-" + new Date().toISOString().slice(2,10).replace(/-/g,"") + "-" + crypto.randomUUID().slice(0,6).toUpperCase();
  const total = Math.max(0,subtotal-discount);
  const category = prepared.every(v=>v.product.category===prepared[0].product.category) ? prepared[0].product.category : "mixed";
  if (payWithWallet) {
    const debit = await env.DB.prepare(
      "UPDATE reseller_wallets SET balance=balance-?,updated_at=datetime('now') WHERE user_id=? AND balance>=?"
    ).bind(total,user.id,total).run();
    if ((debit.meta?.changes||0)!==1) {
      await rollbackReservations();
      return fail("เครดิตตัวแทนไม่เพียงพอ กรุณาเติมเครดิตหรือเลือกโอนเงิน",409);
    }
    walletReserved = true;
  }
  if (pointsUsed>0) {
    const redemption = await env.DB.prepare(
      "UPDATE users SET points_balance=points_balance-?,updated_at=datetime('now') WHERE id=? AND points_balance>=?"
    ).bind(pointsUsed,user.id,pointsUsed).run();
    if ((redemption.meta?.changes||0)!==1) {
      await rollbackReservations();
      return fail("คะแนนสะสมถูกใช้ไปแล้ว กรุณารีเฟรชข้อมูล",409);
    }
    pointsReserved = pointsUsed;
  }
  const orderStatus = payWithWallet ? "paid" : "pending_payment";
  const paymentStatus = payWithWallet ? "paid" : "unpaid";
  const paymentMethod = payWithWallet ? "reseller_wallet" : "manual_transfer";
  const statements = [
    env.DB.prepare("INSERT INTO orders(id,order_number,user_id,reseller_id,category,status,payment_status,subtotal,discount_amount,total_amount,coupon_id,customer_note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(orderId,orderNumber,user.id,user.role==="reseller"?user.id:null,category,orderStatus,paymentStatus,subtotal,discount,total,couponId,String(data.note||"").slice(0,500)),
    env.DB.prepare("INSERT INTO order_events(id,order_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?,?,?)")
      .bind(id(),orderId,user.id,null,orderStatus,payWithWallet?"ชำระเงินด้วยเครดิตตัวแทน":"สร้างคำสั่งซื้อ"),
    env.DB.prepare("INSERT INTO payments(id,order_id,amount,method,status,paid_at) VALUES(?,?,?,?,?,CASE WHEN ?=1 THEN datetime('now') ELSE NULL END)")
      .bind(id(),orderId,total,paymentMethod,payWithWallet?"verified":"pending",payWithWallet?1:0)
  ];
  if (payWithWallet) {
    statements.push(env.DB.prepare(
      "INSERT INTO wallet_transactions(id,user_id,amount,type,status,reference_type,reference_id,note) VALUES(?,?,?,'purchase','completed','order',?,'ชำระคำสั่งซื้อด้วยเครดิตตัวแทน')"
    ).bind(id(),user.id,-total,orderId));
  }
  if (pointsUsed>0) {
    statements.push(env.DB.prepare(
      "INSERT INTO points_ledger(id,user_id,points,type,reference_type,reference_id,note) VALUES(?,?,?,'redeem','order',?,'ใช้คะแนนเป็นส่วนลด 100 คะแนน = 10 บาท')"
    ).bind(id(),user.id,-pointsUsed,orderId));
  }
  if (validAffiliate) {
    statements.push(env.DB.prepare(
      "UPDATE affiliate_visits SET converted_order_id=? WHERE id=(SELECT id FROM affiliate_visits WHERE affiliate_id=? AND converted_order_id IS NULL ORDER BY created_at DESC LIMIT 1)"
    ).bind(orderId,validAffiliate.id));
  }
  for (const item of prepared) {
    statements.push(env.DB.prepare("INSERT INTO order_items(id,order_id,product_id,product_name,product_category,quantity,unit_price,total_price,item_note) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(id(),orderId,item.product.id,item.product.name,item.product.category,item.qty,item.unit,item.unit*item.qty,item.note));
  }
  if (couponId) {
    statements.push(env.DB.prepare("INSERT INTO coupon_redemptions(id,coupon_id,user_id,order_id,discount_amount) VALUES(?,?,?,?,?)").bind(id(),couponId,user.id,orderId,couponDiscount));
    statements.push(env.DB.prepare("UPDATE coupons SET used_count=used_count+1 WHERE id=?").bind(couponId));
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    await rollbackReservations();
    throw error;
  }

  if (payWithWallet) {
    await awardAffiliateCommission(env,user.id,orderId,total);
    await processAutomaticDelivery(env,orderId,user);
    await notify(env,user.id,"ชำระเงินคำสั่งซื้อสำเร็จ","คำสั่งซื้อ "+orderNumber+" ชำระด้วยเครดิตตัวแทนแล้ว","payment","/orders",true);
  }
  await notify(env,null,"มีคำสั่งซื้อใหม่",orderNumber + " • " + user.name + " • ฿" + (total/100).toFixed(2),"order","/admin/orders");
  for (const adminEmail of (env.ADMIN_EMAILS||"").split(",").map(v=>v.trim()).filter(Boolean)) {
    await sendEmail(env,null,adminEmail,"มีคำสั่งซื้อใหม่ "+orderNumber,"มีคำสั่งซื้อใหม่จาก "+user.name+" ยอดชำระ ฿"+(total/100).toFixed(2)+" กรุณาเข้าระบบหลังบ้านเพื่อตรวจสอบ","admin-new-order");
  }
  return json({ok:true,orderId,orderNumber,total,status:payWithWallet?"paid":"pending_payment",paymentMethod},201);
}

async function awardOrderBenefits(env: Env, userId: string, orderId: string, totalAmount: number) {
  const alreadyAwarded = await env.DB.prepare(
    "SELECT id FROM points_ledger WHERE reference_type='order' AND reference_id=? AND type='purchase' LIMIT 1"
  ).bind(orderId).first<{id:string}>();
  const spend = await env.DB.prepare(
    "SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE user_id=? AND payment_status='paid'"
  ).bind(userId).first<{total:number}>();
  const tier = await env.DB.prepare(
    "SELECT name,points_multiplier FROM vip_tiers WHERE min_spend<=? ORDER BY min_spend DESC LIMIT 1"
  ).bind(spend?.total||0).first<{name:string;points_multiplier:number}>();
  const earned = Math.floor(totalAmount / 10000 * Math.max(1,tier?.points_multiplier||1));
  if (!alreadyAwarded && earned > 0) {
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET points_balance=points_balance+?,updated_at=datetime('now') WHERE id=?").bind(earned,userId),
      env.DB.prepare("INSERT INTO points_ledger(id,user_id,points,type,reference_type,reference_id,note) VALUES(?,?,?,'purchase','order',?,'คะแนนจากคำสั่งซื้อ')").bind(id(),userId,earned,orderId)
    ]);
  }
  if (tier) await env.DB.prepare("UPDATE users SET member_tier=?,updated_at=datetime('now') WHERE id=?").bind(tier.name,userId).run();
}

async function awardAffiliateCommission(env: Env, userId: string, orderId: string, totalAmount: number) {
  const existing = await env.DB.prepare(
    "SELECT id FROM affiliate_commissions WHERE order_id=? LIMIT 1"
  ).bind(orderId).first<{id:string}>();
  if (existing) return;
  const attribution = await env.DB.prepare(
    "SELECT v.affiliate_id,p.user_id,p.commission_rate FROM affiliate_visits v " +
    "JOIN affiliate_profiles p ON p.id=v.affiliate_id " +
    "WHERE v.converted_order_id=? AND p.status='active' LIMIT 1"
  ).bind(orderId).first<{affiliate_id:string;user_id:string;commission_rate:number}>();
  if (!attribution || attribution.user_id===userId) return;
  const amount = Math.max(0,Math.floor(totalAmount * Math.max(0,Math.min(50,attribution.commission_rate)) / 100));
  if (amount<=0) return;
  await env.DB.prepare(
    "INSERT INTO affiliate_commissions(id,affiliate_id,order_id,amount,status) VALUES(?,?,?,?,'pending')"
  ).bind(id(),attribution.affiliate_id,orderId,amount).run();
  await notify(env,attribution.user_id,"มีค่าคอมมิชชัน Affiliate ใหม่","คุณได้รับค่าคอมมิชชันรอตรวจสอบ ฿"+(amount/100).toFixed(2),"affiliate","/more",true);
  await logActivity(env,null,"affiliate_commission","affiliate",orderId,"บันทึกค่าคอมมิชชัน ฿"+(amount/100).toFixed(2));
}

async function processAutomaticDelivery(env: Env, orderId: string, actor: User | null) {
  const existing = await env.DB.prepare(
    "SELECT id FROM delivery_jobs WHERE order_id=? AND mode='auto' AND status='completed' LIMIT 1"
  ).bind(orderId).first<{id:string}>();
  if (existing) return {hasAuto:true,ready:true,blocked:false};

  const order = await env.DB.prepare("SELECT id,user_id,order_number,status,total_amount FROM orders WHERE id=?")
    .bind(orderId).first<{id:string;user_id:string;order_number:string;status:string;total_amount:number}>();
  if (!order) return {hasAuto:false,ready:false,blocked:false};

  const rows = await env.DB.prepare(
    "SELECT oi.id,oi.product_id,oi.product_name,oi.quantity,oi.delivery_payload,p.delivery_type,p.download_url " +
    "FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=?"
  ).bind(orderId).all<{id:string;product_id:string;product_name:string;quantity:number;delivery_payload:string|null;delivery_type:string;download_url:string|null}>();

  const allItems = rows.results||[];
  const autoItems = allItems.filter(item=>item.delivery_type==="auto");
  if (!autoItems.length) return {hasAuto:false,ready:false,blocked:false};

  const payloads: Array<Record<string,string>> = [];
  let blocked = false;
  for (const item of autoItems) {
    if (item.delivery_payload) {
      try { payloads.push(JSON.parse(item.delivery_payload) as Record<string,string>); } catch { blocked=true; }
      continue;
    }

    let payload: Record<string,string>|null = null;
    if (item.download_url) {
      try {
        const link = new URL(item.download_url);
        if (link.protocol === "https:") payload = {itemId:item.id,productName:item.product_name,type:"download",value:item.download_url};
      } catch { /* invalid link */ }
    } else {
      const licenseResult = await env.DB.prepare(
        "SELECT id,secret_value FROM product_licenses WHERE product_id=? AND status='available' ORDER BY created_at ASC LIMIT ?"
      ).bind(item.product_id,Math.max(1,item.quantity)).all<{id:string;secret_value:string}>();
      const selected = licenseResult.results||[];
      if (selected.length === Math.max(1,item.quantity)) {
        const assignedIds: string[] = [];
        const licenseValues: string[] = [];
        for (const license of selected) {
          const assigned = await env.DB.prepare(
            "UPDATE product_licenses SET status='delivered',order_id=?,delivered_at=datetime('now') WHERE id=? AND status='available'"
          ).bind(orderId,license.id).run();
          if ((assigned.meta?.changes||0) === 1) {
            assignedIds.push(license.id);
            licenseValues.push(license.secret_value);
          }
        }
        if (assignedIds.length === Math.max(1,item.quantity)) {
          payload = {itemId:item.id,productName:item.product_name,type:"license",values:JSON.stringify(licenseValues)};
        } else if (assignedIds.length) {
          await env.DB.prepare(
            "UPDATE product_licenses SET status='available',order_id=NULL,delivered_at=NULL WHERE id IN ("+assignedIds.map(()=>"?").join(",")+") AND order_id=?"
          ).bind(...assignedIds,orderId).run();
        }
      }
    }

    if (!payload) { blocked=true; continue; }
    await env.DB.prepare("UPDATE order_items SET delivery_payload=? WHERE id=? AND delivery_payload IS NULL")
      .bind(JSON.stringify(payload),item.id).run();
    payloads.push(payload);
  }

  const allAreAuto = allItems.length>0 && allItems.every(item=>item.delivery_type==="auto");
  if (blocked) {
    await env.DB.prepare(
      "INSERT INTO delivery_jobs(id,order_id,mode,status,result_json,attempts,last_error) VALUES(?,?,'auto','failed',?,1,'ขาดสต็อก License หรือ URL ส่งมอบไม่ถูกต้อง')"
    ).bind(id(),orderId,JSON.stringify(payloads)).run();
    const flagged = await env.DB.prepare(
      "UPDATE orders SET risk_flag='auto_delivery_failed' WHERE id=? AND risk_flag IS NULL"
    ).bind(orderId).run();
    if ((flagged.meta?.changes||0)===1) {
      const title = "Auto Delivery ต้องตรวจสอบ";
      const message = order.order_number + " ไม่สามารถส่งมอบสินค้าอัตโนมัติได้ เนื่องจาก License ไม่เพียงพอหรือ URL ดาวน์โหลดไม่ถูกต้อง";
      await notify(env,null,title,message,"warning","/delivery");
      for (const adminEmail of (env.ADMIN_EMAILS||"").split(",").map(v=>v.trim()).filter(Boolean)) {
        await sendEmail(env,null,adminEmail,title,message,"auto-delivery-failed");
      }
      await logActivity(env,actor,"auto_delivery_failed","order",orderId,message);
    }
    return {hasAuto:true,ready:false,blocked:true};
  }
  if (!allAreAuto) {
    await env.DB.prepare(
      "INSERT INTO delivery_jobs(id,order_id,mode,status,result_json,completed_at) VALUES(?,?,'auto','partial',?,datetime('now'))"
    ).bind(id(),orderId,JSON.stringify(payloads)).run();
    return {hasAuto:true,ready:false,blocked:false};
  }

  await env.DB.batch([
    env.DB.prepare("INSERT INTO delivery_jobs(id,order_id,mode,status,result_json,completed_at) VALUES(?,?,'auto','completed',?,datetime('now'))")
      .bind(id(),orderId,JSON.stringify(payloads)),
    env.DB.prepare("UPDATE orders SET status='completed',completed_at=datetime('now'),updated_at=datetime('now') WHERE id=?")
      .bind(orderId),
    env.DB.prepare("INSERT INTO order_events(id,order_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?,'completed','ส่งมอบสินค้าอัตโนมัติเรียบร้อย')")
      .bind(id(),orderId,actor?.id||null,order.status)
  ]);
  await awardOrderBenefits(env,order.user_id,orderId,order.total_amount);
  await notify(env,order.user_id,"ส่งมอบสินค้าอัตโนมัติเรียบร้อยแล้ว",order.order_number+" พร้อมใช้งานแล้ว กรุณาเข้าสู่ระบบเพื่อดูข้อมูลการจัดส่ง","success","/orders",true);
  await logActivity(env,actor,"auto_deliver_order","order",orderId,"ส่งมอบอัตโนมัติ "+order.order_number);
  return {hasAuto:true,ready:true,blocked:false};
}

async function scanAbnormalOrders(env: Env) {
  const setting = await env.DB.prepare("SELECT value FROM app_settings WHERE key='order_alert_minutes'").first<{value:string}>();
  const threshold = Math.max(5,Math.min(240,Number(setting?.value||30)));
  const stale = await env.DB.prepare(
    "SELECT o.id,o.order_number,o.status,o.total_amount,u.name AS customer_name,u.email " +
    "FROM orders o JOIN users u ON u.id=o.user_id " +
    "WHERE o.status IN ('pending_payment','payment_review','processing') AND o.risk_flag IS NULL " +
    "AND o.created_at<datetime('now',?) ORDER BY o.created_at ASC LIMIT 100"
  ).bind("-"+threshold+" minutes").all<{id:string;order_number:string;status:string;total_amount:number;customer_name:string;email:string}>();

  for (const order of stale.results||[]) {
    const flag = "stale_"+order.status;
    const changed = await env.DB.prepare(
      "UPDATE orders SET risk_flag=?,updated_at=datetime('now') WHERE id=? AND risk_flag IS NULL"
    ).bind(flag,order.id).run();
    if ((changed.meta?.changes||0)!==1) continue;
    const title = "ตรวจพบคำสั่งซื้อค้างเกินกำหนด";
    const message = order.order_number+" • "+order.customer_name+" • สถานะ "+order.status+" • ค้างเกิน "+threshold+" นาที";
    await env.DB.prepare(
      "INSERT INTO notifications(id,user_id,target_role,title,body,type,link) VALUES(?,NULL,NULL,?,?,'warning','/more')"
    ).bind(id(),title,message).run();
    for (const adminEmail of (env.ADMIN_EMAILS||"").split(",").map(v=>v.trim()).filter(Boolean)) {
      await sendEmail(env,null,adminEmail,title,message,"abnormal-order");
    }
    await logActivity(env,null,"flag_abnormal_order","order",order.id,message);
  }
}

async function handleApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  if (path === "/api/health") return json({ok:true,service:"Member API",database:"Cloudflare D1"});
  if (path === "/api/auth/google/diagnostic" && method === "GET") return googleDiagnostic(env);
  if (path === "/api/auth/google" && method === "GET") return googleStart(req,env);
  if (path === "/api/auth/google/callback" && method === "GET") return googleCallback(req,env);
  if (!["GET","HEAD","OPTIONS"].includes(method) && !originAllowed(req)) return fail("คำขอไม่ผ่านการตรวจสอบต้นทาง",403);
  if (path === "/api/auth/logout" && method === "POST") {
    const token = cookie(req,SESSION_COOKIE);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({ok:true},200,{ "set-cookie":cookieHeader(req,SESSION_COOKIE,"",0) });
  }
  const user = await requireUser(req,env);
  const admin = isAdmin(user);

  if (path === "/api/me" && method === "GET") return user ? json({ok:true,user}) : fail("กรุณาเข้าสู่ระบบด้วย Google",401);
  if (path === "/api/profile" && method === "PATCH") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const data = await bodyJson(req);
    const name = String(data.name||"").trim().slice(0,80);
    if (name.length < 2) return fail("ชื่อควรมีอย่างน้อย 2 ตัวอักษร");
    await env.DB.prepare("UPDATE users SET name=?,updated_at=datetime('now') WHERE id=?").bind(name,user.id).run();
    await logActivity(env,user,"update_profile","user",user.id,"แก้ไขชื่อสมาชิก");
    return json({ok:true,name});
  }
  if (path === "/api/products" && method === "GET") {
    const category = url.searchParams.get("category");
    const query = url.searchParams.get("q");
    let sql = "SELECT p.id,p.sku,p.name,p.slug,p.description,p.category,p.image_url,p.price,p.reseller_price,p.stock,p.delivery_type,p.download_url,p.license_type,p.metadata_json," +
      "(SELECT MIN(fsi.sale_price) FROM flash_sale_items fsi JOIN flash_sales fs ON fs.id=fsi.flash_sale_id WHERE fsi.product_id=p.id AND fs.status IN ('scheduled','active') AND fs.starts_at<=datetime('now') AND fs.ends_at>=datetime('now') AND (fsi.quota IS NULL OR fsi.sold_count<fsi.quota)) AS flash_sale_price " +
      "FROM products p WHERE p.is_active=1";
    const params: Array<string | number | boolean | null> = [];
    if (category && ["app","game_topup","font"].includes(category)) { sql += " AND category=?"; params.push(category); }
    if (query) { sql += " AND (name LIKE ? OR description LIKE ?)"; params.push("%"+query+"%","%"+query+"%"); }
    sql += " ORDER BY sort_order ASC,created_at DESC LIMIT 100";
    const result = await env.DB.prepare(sql).bind(...params).all();
    const memberTier = user && user.role!=="reseller"
      ? await env.DB.prepare("SELECT discount_percent FROM vip_tiers WHERE name=?").bind(user.member_tier).first<{discount_percent:number}>()
      : null;
    if (!admin) {
      const publicProducts = (result.results||[]).map((row:Record<string,unknown>) => {
        const { download_url, ...safe } = row;
        return {...safe,vip_discount_percent:memberTier?.discount_percent||0};
      });
      return json({ok:true,products:publicProducts});
    }
    return json({ok:true,products:result.results||[]});
  }
  const productMatch = path.match(/^\/api\/products\/([^/]+)$/);
  if (productMatch && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const productId = productMatch[1];
    const current = await env.DB.prepare("SELECT id FROM products WHERE id=?").bind(productId).first();
    if (!current) return fail("ไม่พบสินค้า",404);
    const updates: string[] = [];
    const values: Array<string | number | null> = [];
    const allowed: Record<string,string> = {name:"name",description:"description",category:"category",price:"price",reseller_price:"reseller_price",stock:"stock",delivery_type:"delivery_type",download_url:"download_url",license_type:"license_type",image_url:"image_url",is_active:"is_active",sort_order:"sort_order"};
    for (const [key,column] of Object.entries(allowed)) {
      if (Object.prototype.hasOwnProperty.call(d,key)) {
        updates.push(column+"=?");
        const value = d[key];
        values.push(value===null?null:(["price","reseller_price","stock","is_active","sort_order"].includes(key)?Number(value):String(value)));
      }
    }
    if (!updates.length) return fail("ไม่มีข้อมูลที่ต้องการแก้ไข");
    updates.push("updated_at=datetime('now')");
    await env.DB.prepare("UPDATE products SET "+updates.join(",")+" WHERE id=?").bind(...values,productId).run();
    await logActivity(env,user,"update_product","product",productId,"แก้ไขข้อมูลสินค้า");
    return json({ok:true});
  }
  if (path === "/api/products" && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    if (!String(d.name||"").trim() || !["app","game_topup","font"].includes(String(d.category))) return fail("ข้อมูลสินค้าไม่ครบ");
    const productId = id();
    const slug = String(d.slug||d.name).toLowerCase().trim().replace(/[^a-z0-9ก-๙]+/g,"-").replace(/^-|-$/g,"") + "-" + productId.slice(0,5);
    await env.DB.prepare("INSERT INTO products(id,sku,name,slug,description,category,image_url,price,reseller_price,stock,delivery_type,download_url,license_type,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(productId,String(d.sku||"").slice(0,60)||null,String(d.name).slice(0,120),slug,String(d.description||"").slice(0,2000),String(d.category),String(d.image_url||"")||null,Math.max(0,Number(d.price)||0),Math.max(0,Number(d.reseller_price)||0),d.stock===null?null:Math.max(0,Number(d.stock)||0),String(d.delivery_type||"manual"),String(d.download_url||"")||null,String(d.license_type||"")||null,JSON.stringify(d.metadata||{})).run();
    await logActivity(env,user,"create_product","product",productId,"เพิ่มสินค้า "+String(d.name));
    return json({ok:true,id:productId},201);
  }
  if (path === "/api/orders" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const category = url.searchParams.get("category");
    const validCategory = category && ["app","game_topup","font","mixed"].includes(category) ? category : null;
    const adminSql = "SELECT o.*,u.name AS customer_name,u.email AS customer_email,(SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) AS item_count FROM orders o JOIN users u ON u.id=o.user_id " + (validCategory?"WHERE o.category=? ":"") + "ORDER BY o.created_at DESC LIMIT 100";
    const memberSql = "SELECT o.*,(SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) AS item_count FROM orders o WHERE o.user_id=? " + (validCategory?"AND o.category=? ":"") + "ORDER BY o.created_at DESC LIMIT 100";
    const result = admin
      ? await env.DB.prepare(adminSql).bind(...(validCategory?[validCategory]:[])).all()
      : await env.DB.prepare(memberSql).bind(...[user.id,...(validCategory?[validCategory]:[])]).all();
    return json({ok:true,orders:result.results||[]});
  }
  if (path === "/api/order-types" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const sql = admin
      ? "SELECT category,COUNT(*) AS orders,COALESCE(SUM(total_amount),0) AS total_amount FROM orders GROUP BY category ORDER BY orders DESC"
      : "SELECT category,COUNT(*) AS orders,COALESCE(SUM(total_amount),0) AS total_amount FROM orders WHERE user_id=? GROUP BY category ORDER BY orders DESC";
    const result = admin ? await env.DB.prepare(sql).all() : await env.DB.prepare(sql).bind(user.id).all();
    return json({ok:true,categories:result.results||[]});
  }
  if (path === "/api/orders" && method === "POST") return user ? createOrder(req,env,user) : fail("กรุณาเข้าสู่ระบบ",401);
  const statusMatch = path.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
  if (statusMatch && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const orderId = statusMatch[1];
    const d = await bodyJson(req);
    const status = String(d.status||"");
    const allowed = ["pending_payment","payment_review","paid","processing","game_completed","email_retrieved","delivered","completed","issue","cancelled","refund_pending","refunded"];
    if (!allowed.includes(status)) return fail("สถานะไม่ถูกต้อง");
    const order = await env.DB.prepare("SELECT id,user_id,order_number,status,payment_status,total_amount FROM orders WHERE id=?").bind(orderId).first<{id:string;user_id:string;order_number:string;status:string;payment_status:string;total_amount:number}>();
    if (!order) return fail("ไม่พบคำสั่งซื้อ",404);
    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status=?,payment_status=CASE WHEN ? IN ('paid','processing','game_completed','email_retrieved','delivered','completed') THEN 'paid' ELSE payment_status END,updated_at=datetime('now'),completed_at=CASE WHEN ? IN ('completed','game_completed','email_retrieved') THEN datetime('now') ELSE completed_at END,admin_note=COALESCE(?,admin_note) WHERE id=?").bind(status,status,status,String(d.note||"")||null,orderId),
      env.DB.prepare("INSERT INTO order_events(id,order_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?,?,?)").bind(id(),orderId,user!.id,order.status,status,String(d.note||"")),
      env.DB.prepare("UPDATE payments SET status=CASE WHEN ? IN ('paid','processing','game_completed','email_retrieved','delivered','completed') THEN 'verified' WHEN ? IN ('cancelled','refunded') THEN ? ELSE status END,checked_by=?,paid_at=CASE WHEN ? IN ('paid','processing','game_completed','email_retrieved','delivered','completed') THEN datetime('now') ELSE paid_at END WHERE order_id=?").bind(status,status,status,user!.id,status,orderId)
    ]);
    const finalStatuses = ["completed","delivered","game_completed","email_retrieved"];
    if (finalStatuses.includes(status)) await awardOrderBenefits(env,order.user_id,orderId,order.total_amount);
    const labels: Record<string,string> = { paid:"ชำระเงินแล้ว",processing:"กำลังดำเนินการ",game_completed:"เติมเกมสำเร็จ",email_retrieved:"ดึงเมลเรียบร้อย",delivered:"ส่งมอบสินค้าแล้ว",completed:"คำสั่งซื้อสำเร็จ",issue:"พบปัญหาในคำสั่งซื้อ",cancelled:"คำสั่งซื้อถูกยกเลิก",refund_pending:"อยู่ระหว่างตรวจสอบการคืนเงิน",refunded:"คืนเงินเรียบร้อย",payment_review:"กำลังตรวจสอบการชำระเงิน" };
    await notify(env,order.user_id,"อัปเดตคำสั่งซื้อ "+order.order_number,labels[status]||status,"order","/orders",true);
    let effectiveStatus = status;
    if (status === "paid") {
      await awardAffiliateCommission(env,order.user_id,orderId,order.total_amount);
      const delivery = await processAutomaticDelivery(env,orderId,user);
      if (delivery.ready) effectiveStatus = "completed";
    }
    await logActivity(env,user,"update_order_status","order",orderId,"เปลี่ยนสถานะเป็น "+effectiveStatus);
    return json({ok:true,status:effectiveStatus});
  }
  const deliveryMatch = path.match(/^\/api\/admin\/orders\/([^/]+)\/deliver$/);
  if (deliveryMatch && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const orderId = deliveryMatch[1];
    const d = await bodyJson(req);
    const order = await env.DB.prepare(
      "SELECT id,user_id,order_number,status,payment_status,total_amount FROM orders WHERE id=?"
    ).bind(orderId).first<{id:string;user_id:string;order_number:string;status:string;payment_status:string;total_amount:number}>();
    if (!order) return fail("ไม่พบคำสั่งซื้อ",404);
    if (order.payment_status !== "paid") return fail("ต้องยืนยันการชำระเงินก่อนส่งมอบสินค้า",409);
    if (["completed","delivered"].includes(order.status)) return json({ok:true,delivered:true,alreadyDelivered:true});

    const automatic = await processAutomaticDelivery(env,orderId,user);
    if (automatic.blocked) return fail("ส่งมอบอัตโนมัติไม่สำเร็จ: ตรวจสอบสต็อก License หรือ URL ดาวน์โหลด",409);

    const items = await env.DB.prepare(
      "SELECT oi.id,oi.product_name,oi.delivery_payload,p.delivery_type,p.download_url FROM order_items oi " +
      "JOIN products p ON p.id=oi.product_id WHERE oi.order_id=?"
    ).bind(orderId).all<{id:string;product_name:string;delivery_payload:string|null;delivery_type:string;download_url:string|null}>();
    const rows = items.results||[];
    if (rows.some(item=>item.delivery_type==="api")) return fail("สินค้าประเภท API ยังไม่ได้เชื่อมต่อผู้ให้บริการ กรุณาดำเนินการผ่านช่องทางที่ตั้งค่าไว้ก่อน",409);
    if (rows.length>0 && rows.every(item=>item.delivery_type==="auto")) {
      if (automatic.ready) return json({ok:true,delivered:true,automatic:true});
      return fail("ระบบยังไม่สามารถส่งมอบสินค้าอัตโนมัติได้",409);
    }

    const resultPayload: Array<Record<string,string>> = [];
    for (const item of rows) {
      if (item.delivery_payload) {
        try { resultPayload.push(JSON.parse(item.delivery_payload) as Record<string,string>); } catch { /* ignore malformed payload */ }
      } else if (item.delivery_type==="manual" && item.download_url) {
        try {
          const link = new URL(item.download_url);
          if (link.protocol==="https:") {
            const payload = {itemId:item.id,productName:item.product_name,type:"download",value:item.download_url};
            resultPayload.push(payload);
            await env.DB.prepare("UPDATE order_items SET delivery_payload=? WHERE id=? AND delivery_payload IS NULL")
              .bind(JSON.stringify(payload),item.id).run();
          }
        } catch { /* invalid manual download link */ }
      }
    }

    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status='completed',delivery_note=?,completed_at=datetime('now'),updated_at=datetime('now') WHERE id=?")
        .bind(String(d.note||"ส่งมอบโดยแอดมิน").slice(0,2000),orderId),
      env.DB.prepare("INSERT INTO order_events(id,order_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?, 'completed',?)")
        .bind(id(),orderId,user!.id,order.status,String(d.note||"ส่งมอบสินค้าเรียบร้อย")),
      env.DB.prepare("INSERT INTO delivery_jobs(id,order_id,mode,status,result_json,completed_at) VALUES(?,?,'manual','completed',?,datetime('now'))")
        .bind(id(),orderId,JSON.stringify(resultPayload))
    ]);
    await awardOrderBenefits(env,order.user_id,orderId,order.total_amount);
    await notify(env,order.user_id,"ส่งมอบสินค้าเรียบร้อยแล้ว",order.order_number+" ดำเนินการส่งมอบเรียบร้อย กรุณาเข้าสู่ระบบเพื่อดูรายละเอียด","success","/orders",true);
    await logActivity(env,user,"deliver_order","order",orderId,"ส่งมอบสินค้า "+order.order_number);
    return json({ok:true,delivered:true,result:resultPayload});
  }
  const orderDetail = path.match(/^\/api\/orders\/([^/]+)$/);
  if (orderDetail && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const order = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderDetail[1]).first<Record<string,unknown>>();
    if (!order || (!admin && order.user_id !== user.id)) return fail("ไม่พบคำสั่งซื้อ",404);
    const [items,events,deliveries] = await Promise.all([
      env.DB.prepare("SELECT * FROM order_items WHERE order_id=?").bind(orderDetail[1]).all(),
      env.DB.prepare("SELECT from_status,to_status,note,created_at FROM order_events WHERE order_id=? ORDER BY created_at ASC").bind(orderDetail[1]).all(),
      env.DB.prepare("SELECT id,mode,status,result_json,completed_at FROM delivery_jobs WHERE order_id=? AND status='completed' ORDER BY created_at DESC LIMIT 5").bind(orderDetail[1]).all()
    ]);
    return json({ok:true,order,items:items.results||[],events:events.results||[],deliveries:deliveries.results||[]});
  }
  if (path === "/api/notifications" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = await env.DB.prepare("SELECT * FROM notifications WHERE user_id=? OR (user_id IS NULL AND (target_role IS NULL OR target_role=?) AND ?=1) ORDER BY created_at DESC LIMIT 50").bind(user.id,user.role,admin?1:0).all();
    return json({ok:true,notifications:rows.results||[]});
  }
  const notifRead = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (notifRead && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    await env.DB.prepare("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?").bind(notifRead[1],user.id).run();
    return json({ok:true});
  }
  if (path === "/api/dashboard" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const [orders,spend,unread,recent] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS total FROM orders WHERE user_id=?").bind(user.id).first<{total:number}>(),
      env.DB.prepare("SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE user_id=? AND payment_status='paid'").bind(user.id).first<{total:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM notifications WHERE user_id=? AND read_at IS NULL").bind(user.id).first<{total:number}>(),
      env.DB.prepare("SELECT id,order_number,status,total_amount,created_at FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 5").bind(user.id).all()
    ]);
    return json({ok:true,stats:{orders:orders?.total||0,spend:spend?.total||0,unread:unread?.total||0,points:user.points_balance},recent:recent.results||[]});
  }
  if (path === "/api/admin/stats" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const [members,orders,sales,pending,products,resellers] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE date(created_at)=date('now')").first<{n:number}>(),
      env.DB.prepare("SELECT COALESCE(SUM(total_amount),0) AS n FROM orders WHERE payment_status='paid' AND date(created_at)=date('now')").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('pending_payment','payment_review','processing')").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE is_active=1").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM resellers WHERE status='approved'").first<{n:number}>()
    ]);
    return json({ok:true,stats:{members:members?.n||0,todayOrders:orders?.n||0,todaySales:sales?.n||0,pending:pending?.n||0,products:products?.n||0,resellers:resellers?.n||0}});
  }
  if (path === "/api/admin/members" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const q = url.searchParams.get("q");
    const sql = "SELECT u.id,u.name,u.email,u.role,u.member_tier,u.points_balance,u.status,u.created_at,(SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id) AS order_count FROM users u " + (q?"WHERE u.name LIKE ? OR u.email LIKE ? ":"") + "ORDER BY u.created_at DESC LIMIT 100";
    const rows = q ? await env.DB.prepare(sql).bind("%"+q+"%","%"+q+"%").all() : await env.DB.prepare(sql).all();
    return json({ok:true,members:rows.results||[]});
  }
  if (path === "/api/reseller/apply" && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const existing = await env.DB.prepare("SELECT id,status FROM resellers WHERE user_id=?").bind(user.id).first<{id:string;status:string}>();
    if (existing) return json({ok:true,status:existing.status});
    const code = "RS" + crypto.randomUUID().slice(0,7).toUpperCase();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO resellers(id,user_id,reseller_code,status) VALUES(?,?,?,'pending')").bind(id(),user.id,code),
      env.DB.prepare("INSERT INTO reseller_wallets(user_id,balance) VALUES(?,0)").bind(user.id),
      env.DB.prepare("INSERT INTO notifications(id,user_id,title,body,type) VALUES(?,NULL,'มีคำขอสมัครตัวแทนใหม่',?,'reseller')").bind(id(),user.name+" ส่งคำขอสมัครตัวแทน")
    ]);
    await logActivity(env,user,"apply_reseller","reseller",user.id,"สมัครเป็นตัวแทน");
    return json({ok:true,status:"pending",code},201);
  }
  if (path === "/api/reseller/summary" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const [profile,wallet,sales] = await Promise.all([
      env.DB.prepare("SELECT * FROM resellers WHERE user_id=?").bind(user.id).first(),
      env.DB.prepare("SELECT balance FROM reseller_wallets WHERE user_id=?").bind(user.id).first(),
      env.DB.prepare("SELECT COUNT(*) AS count,COALESCE(SUM(total_amount),0) AS total FROM orders WHERE reseller_id=?").bind(user.id).first()
    ]);
    return json({ok:true,profile:profile||null,wallet:wallet||{balance:0},sales:sales||{count:0,total:0}});
  }
  if (path === "/api/coupons" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = admin
      ? await env.DB.prepare("SELECT * FROM coupons ORDER BY created_at DESC LIMIT 100").all()
      : await env.DB.prepare("SELECT id,code,title,discount_type,discount_value,min_order_amount,max_discount,ends_at FROM coupons WHERE is_active=1 AND (starts_at IS NULL OR starts_at<=datetime('now')) AND (ends_at IS NULL OR ends_at>=datetime('now')) AND (usage_limit IS NULL OR used_count<usage_limit) ORDER BY created_at DESC LIMIT 100").all();
    return json({ok:true,coupons:rows.results||[]});
  }
  if (path === "/api/coupons/validate" && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const d = await bodyJson(req);
    const coupon = await env.DB.prepare("SELECT * FROM coupons WHERE code=? COLLATE NOCASE AND is_active=1 AND (starts_at IS NULL OR starts_at<=datetime('now')) AND (ends_at IS NULL OR ends_at>=datetime('now'))").bind(String(d.code||"")).first<Record<string,unknown>>();
    if (!coupon) return fail("ไม่พบคูปองหรือหมดอายุแล้ว",404);
    return json({ok:true,coupon:{code:coupon.code,title:coupon.title,discount_type:coupon.discount_type,discount_value:coupon.discount_value,min_order_amount:coupon.min_order_amount}});
  }
  if (path === "/api/admin/coupons" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT * FROM coupons ORDER BY created_at DESC LIMIT 100").all();
    return json({ok:true,coupons:rows.results||[]});
  }
  if (path === "/api/admin/coupons" && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const code = String(d.code||"").trim().toUpperCase();
    if (!code || !String(d.title||"").trim()) return fail("กรอกข้อมูลคูปองให้ครบ");
    await env.DB.prepare("INSERT INTO coupons(id,code,title,discount_type,discount_value,min_order_amount,max_discount,usage_limit,per_user_limit,starts_at,ends_at,is_active) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)")
      .bind(id(),code,String(d.title),d.discountType==="percent"?"percent":"fixed",Math.max(1,Number(d.discountValue)||1),Math.max(0,Number(d.minOrderAmount)||0),d.maxDiscount?Number(d.maxDiscount):null,d.usageLimit?Number(d.usageLimit):null,Math.max(1,Number(d.perUserLimit)||1),String(d.startsAt||"")||null,String(d.endsAt||"")||null).run();
    await logActivity(env,user,"create_coupon","coupon",code,"สร้างคูปอง "+code);
    return json({ok:true},201);
  }
  if (path === "/api/points" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = await env.DB.prepare("SELECT * FROM points_ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
    return json({ok:true,balance:user.points_balance,ledger:rows.results||[]});
  }
  if (path === "/api/vip" && method === "GET") {
    const tiers = await env.DB.prepare("SELECT * FROM vip_tiers ORDER BY sort_order").all();
    if (!user) return json({ok:true,tiers:tiers.results||[]});
    const spend = await env.DB.prepare("SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE user_id=? AND payment_status='paid'").bind(user.id).first<{total:number}>();
    const matched = await env.DB.prepare("SELECT * FROM vip_tiers WHERE min_spend<=? ORDER BY min_spend DESC LIMIT 1").bind(spend?.total||0).first();
    return json({ok:true,tiers:tiers.results||[],current:matched||null,totalSpend:spend?.total||0});
  }
  if (path === "/api/reviews" && method === "GET") {
    const productId = url.searchParams.get("productId");
    const reviewSql = "SELECT r.*,u.name AS member_name FROM reviews r JOIN users u ON u.id=r.user_id " + (admin?"WHERE 1=1 ":"WHERE r.status='published' ") + (productId?"AND r.product_id=? ":"") + "ORDER BY r.created_at DESC LIMIT 100";
    const rows = await env.DB.prepare(reviewSql).bind(...(productId?[productId]:[])).all();
    return json({ok:true,reviews:rows.results||[]});
  }
  if (path === "/api/reviews" && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const d = await bodyJson(req);
    const rating = Math.max(1,Math.min(5,Number(d.rating)||5));
    const eligible = await env.DB.prepare("SELECT oi.order_id FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.user_id=? AND oi.product_id=? AND o.payment_status='paid' LIMIT 1").bind(user.id,String(d.productId||"")).first<{order_id:string}>();
    if (!eligible) return fail("รีวิวได้เมื่อซื้อสินค้านี้แล้วเท่านั้น",403);
    await env.DB.prepare("INSERT INTO reviews(id,user_id,product_id,order_id,rating,title,body,status) VALUES(?,?,?,?,?,?,?,'pending')").bind(id(),user.id,String(d.productId),eligible.order_id,rating,String(d.title||"").slice(0,100),String(d.body||"").slice(0,1000)).run();
    return json({ok:true,status:"pending"},201);
  }
  const reviewDecision = path.match(/^\/api\/admin\/reviews\/([^/]+)$/);
  if (reviewDecision && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const status = ["published","hidden"].includes(String(d.status)) ? String(d.status) : "pending";
    await env.DB.prepare("UPDATE reviews SET status=? WHERE id=?").bind(status,reviewDecision[1]).run();
    await logActivity(env,user,"moderate_review","review",reviewDecision[1],"ตั้งสถานะรีวิวเป็น "+status);
    return json({ok:true,status});
  }
  if (path === "/api/affiliate" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    let profile = await env.DB.prepare("SELECT * FROM affiliate_profiles WHERE user_id=?").bind(user.id).first<Record<string,unknown>>();
    if (!profile) {
      const code = "AF" + crypto.randomUUID().slice(0,8).toUpperCase();
      await env.DB.prepare("INSERT INTO affiliate_profiles(id,user_id,referral_code) VALUES(?,?,?)").bind(id(),user.id,code).run();
      profile = await env.DB.prepare("SELECT * FROM affiliate_profiles WHERE user_id=?").bind(user.id).first<Record<string,unknown>>();
    }
    const [visits,commissions] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS total FROM affiliate_visits WHERE affiliate_id=?").bind(profile!.id).first<{total:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(amount),0) AS amount,COALESCE(SUM(CASE WHEN status='pending' THEN amount ELSE 0 END),0) AS pending FROM affiliate_commissions WHERE affiliate_id=?").bind(profile!.id).first<{total:number;amount:number;pending:number}>()
    ]);
    return json({ok:true,profile,visits:visits?.total||0,commissions:commissions||{total:0,amount:0,pending:0}});
  }
  if (path === "/api/admin/affiliate-commissions" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare(
      "SELECT c.*,u.name AS affiliate_name,u.email AS affiliate_email,o.order_number,o.total_amount AS order_total " +
      "FROM affiliate_commissions c JOIN affiliate_profiles a ON a.id=c.affiliate_id " +
      "JOIN users u ON u.id=a.user_id JOIN orders o ON o.id=c.order_id " +
      "ORDER BY CASE c.status WHEN 'pending' THEN 0 ELSE 1 END,c.created_at DESC LIMIT 200"
    ).all();
    return json({ok:true,commissions:rows.results||[]});
  }
  const affiliateCommissionAction = path.match(/^\/api\/admin\/affiliate-commissions\/([^/]+)$/);
  if (affiliateCommissionAction && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const status = ["approved","paid","rejected"].includes(String(d.status)) ? String(d.status) : "";
    if (!status) return fail("สถานะค่าคอมมิชชันไม่ถูกต้อง");
    const commission = await env.DB.prepare(
      "SELECT c.id,c.amount,c.status,a.user_id FROM affiliate_commissions c JOIN affiliate_profiles a ON a.id=c.affiliate_id WHERE c.id=?"
    ).bind(affiliateCommissionAction[1]).first<{id:string;amount:number;status:string;user_id:string}>();
    if (!commission) return fail("ไม่พบรายการค่าคอมมิชชัน",404);
    if (commission.status==="paid" || commission.status==="rejected") return fail("รายการนี้ปิดสถานะแล้ว",409);
    await env.DB.prepare("UPDATE affiliate_commissions SET status=? WHERE id=?").bind(status,commission.id).run();
    await notify(env,commission.user_id,"อัปเดตค่าคอมมิชชัน Affiliate","สถานะรายการ: "+status,"affiliate","/more",true);
    await logActivity(env,user,"update_affiliate_commission","affiliate",commission.id,"เปลี่ยนสถานะค่าคอมมิชชันเป็น "+status);
    return json({ok:true,status});
  }
  if (path === "/api/affiliate/visit" && method === "POST") {
    const d = await bodyJson(req);
    const code = String(d.code||"").trim().toUpperCase();
    const profile = await env.DB.prepare("SELECT id,user_id FROM affiliate_profiles WHERE referral_code=? AND status='active'").bind(code).first<{id:string;user_id:string}>();
    if (profile && profile.user_id!==user?.id) {
      await env.DB.prepare("INSERT INTO affiliate_visits(id,affiliate_id) VALUES(?,?)").bind(id(),profile.id).run();
      return json({ok:true},200,{"set-cookie":cookieHeader(req,"member_affiliate",code,30*DAY)});
    }
    return json({ok:true});
  }
  if (path === "/api/flash-sales" && method === "GET") {
    const rows = await env.DB.prepare("SELECT fs.id,fs.title,fs.starts_at,fs.ends_at,fs.status, fsi.product_id,fsi.sale_price,fsi.quota,fsi.sold_count,p.name AS product_name FROM flash_sales fs JOIN flash_sale_items fsi ON fsi.flash_sale_id=fs.id JOIN products p ON p.id=fsi.product_id WHERE fs.status IN ('scheduled','active') AND fs.ends_at>=datetime('now') ORDER BY fs.starts_at ASC LIMIT 100").all();
    return json({ok:true,flashSales:rows.results||[]});
  }
  if (path === "/api/admin/flash-sales" && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const flashId = id();
    await env.DB.prepare("INSERT INTO flash_sales(id,title,starts_at,ends_at,status) VALUES(?,?,?,?,'scheduled')").bind(flashId,String(d.title||"Flash Sale"),String(d.startsAt),String(d.endsAt)).run();
    if (d.productId) await env.DB.prepare("INSERT INTO flash_sale_items(id,flash_sale_id,product_id,sale_price,quota) VALUES(?,?,?,?,?)").bind(id(),flashId,String(d.productId),Math.max(0,Number(d.salePrice)||0),d.quota?Number(d.quota):null).run();
    await logActivity(env,user,"create_flash_sale","flash_sale",flashId,"สร้าง Flash Sale");
    return json({ok:true,id:flashId},201);
  }
  if (path === "/api/tickets" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = admin
      ? await env.DB.prepare("SELECT t.*,u.name AS member_name FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.created_at DESC LIMIT 100").all()
      : await env.DB.prepare("SELECT * FROM tickets WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
    return json({ok:true,tickets:rows.results||[]});
  }
    const ticketMessages = path.match(/^\/api\/tickets\/([^/]+)\/messages$/);
  if (ticketMessages && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const ticket = await env.DB.prepare("SELECT id,user_id FROM tickets WHERE id=?").bind(ticketMessages[1]).first<{id:string;user_id:string}>();
    if (!ticket || (!admin && ticket.user_id!==user.id)) return fail("ไม่พบ Ticket",404);
    const messages = await env.DB.prepare(
      "SELECT m.id,m.message,m.attachment_url,m.created_at,u.id AS sender_id,u.name AS sender_name,u.role AS sender_role " +
      "FROM ticket_messages m JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.created_at ASC"
    ).bind(ticket.id).all();
    return json({ok:true,messages:messages.results||[]});
  }
  const ticketMessageMatch = path.match(/^\/api\/tickets\/([^/]+)\/messages$/);
  if (ticketMessageMatch && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const ticket = await env.DB.prepare("SELECT id,user_id FROM tickets WHERE id=?").bind(ticketMessageMatch[1]).first<{id:string;user_id:string}>();
    if (!ticket || (!admin && ticket.user_id!==user.id)) return fail("ไม่พบ Ticket",404);
    const d = await bodyJson(req);
    const message = String(d.message||"").trim().slice(0,3000);
    if (!message) return fail("กรุณากรอกรายละเอียด");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO ticket_messages(id,ticket_id,sender_id,message) VALUES(?,?,?,?)").bind(id(),ticket.id,user.id,message),
      env.DB.prepare("UPDATE tickets SET updated_at=datetime('now'),status=CASE WHEN ?=1 THEN 'waiting_customer' ELSE 'waiting_admin' END WHERE id=?").bind(admin?1:0,ticket.id)
    ]);
    await logActivity(env,user,"reply_ticket","ticket",ticket.id,"ตอบกลับ Ticket");
    return json({ok:true},201);
  }
  if (path === "/api/tickets" && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const d = await bodyJson(req);
    const ticketId = id();
    const number = "TK-" + ticketId.slice(0,8).toUpperCase();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO tickets(id,ticket_number,user_id,order_id,subject,category,priority) VALUES(?,?,?,?,?,?,?)").bind(ticketId,number,user.id,String(d.orderId||"")||null,String(d.subject||"ไม่ระบุหัวข้อ").slice(0,160),String(d.category||"general"),String(d.priority||"normal")),
      env.DB.prepare("INSERT INTO ticket_messages(id,ticket_id,sender_id,message) VALUES(?,?,?,?)").bind(id(),ticketId,user.id,String(d.message||"").slice(0,3000))
    ]);
    return json({ok:true,ticketId,ticketNumber:number},201);
  }
  if (path === "/api/refunds" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = admin ? await env.DB.prepare("SELECT r.*,u.name AS member_name,o.order_number FROM refund_claims r JOIN users u ON u.id=r.user_id JOIN orders o ON o.id=r.order_id ORDER BY r.created_at DESC LIMIT 100").all()
      : await env.DB.prepare("SELECT r.*,o.order_number FROM refund_claims r JOIN orders o ON o.id=r.order_id WHERE r.user_id=? ORDER BY r.created_at DESC").bind(user.id).all();
    return json({ok:true,claims:rows.results||[]});
  }
  const refundDecision = path.match(/^\/api\/admin\/refunds\/([^/]+)$/);
  if (refundDecision && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const status = ["approved","rejected","refunded"].includes(String(d.status)) ? String(d.status) : "pending";
    const claim = await env.DB.prepare("SELECT id,user_id,claim_number,order_id FROM refund_claims WHERE id=?").bind(refundDecision[1]).first<{id:string;user_id:string;claim_number:string;order_id:string}>();
    if (!claim) return fail("ไม่พบคำขอคืนเงิน",404);
    await env.DB.prepare("UPDATE refund_claims SET status=?,refund_amount=?,reviewed_by=?,admin_note=?,updated_at=datetime('now') WHERE id=?")
      .bind(status,d.refundAmount===undefined?null:Math.max(0,Number(d.refundAmount)||0),user!.id,String(d.adminNote||"").slice(0,1000),claim.id).run();
    await notify(env,claim.user_id,"อัปเดตคำขอคืนเงิน "+claim.claim_number,"สถานะคำขอ: "+status,"refund","/account",true);
    await logActivity(env,user,"review_refund","refund",claim.id,"อัปเดตคำขอเป็น "+status);
    return json({ok:true,status});
  }
  if (path === "/api/refunds" && method === "POST") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const d = await bodyJson(req);
    const order = await env.DB.prepare("SELECT id,total_amount FROM orders WHERE id=? AND user_id=? AND payment_status='paid'").bind(String(d.orderId||""),user.id).first<{id:string;total_amount:number}>();
    if (!order) return fail("ไม่พบออเดอร์ที่สามารถยื่นเคลมได้",404);
    const claimId = id();
    await env.DB.prepare("INSERT INTO refund_claims(id,claim_number,order_id,user_id,reason,details,evidence_url) VALUES(?,?,?,?,?,?,?)").bind(claimId,"RF-"+claimId.slice(0,8).toUpperCase(),order.id,user.id,String(d.reason||"other"),String(d.details||"").slice(0,2000),String(d.evidenceUrl||"")||null).run();
    await env.DB.prepare("UPDATE orders SET status='refund_pending',updated_at=datetime('now') WHERE id=?").bind(order.id).run();
    await notify(env,null,"มีคำขอคืนเงิน/เคลมใหม่","คำขอ "+claimId+" รอตรวจสอบ","refund","/admin/refunds");
    return json({ok:true,claimId},201);
  }
  if (path === "/api/admin/activity" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 100").all();
    return json({ok:true,activities:rows.results||[]});
  }
  if (path === "/api/admin/anomalies" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const minutes = Math.max(5,Math.min(240,Number(url.searchParams.get("minutes"))||30));
    const rows = await env.DB.prepare("SELECT o.id,o.order_number,o.status,o.payment_status,o.created_at,u.name AS customer_name,u.email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.status IN ('pending_payment','payment_review','processing') AND o.created_at < datetime('now',?) ORDER BY o.created_at ASC LIMIT 100").bind("-"+minutes+" minutes").all();
    return json({ok:true,minutes,anomalies:rows.results||[]});
  }
  if (path === "/api/admin/delivery-jobs" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT d.*,o.order_number FROM delivery_jobs d JOIN orders o ON o.id=d.order_id ORDER BY d.created_at DESC LIMIT 100").all();
    return json({ok:true,jobs:rows.results||[]});
  }
  if (path === "/api/admin/resellers" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT r.*,u.name,u.email FROM resellers r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC").all();
    return json({ok:true,resellers:rows.results||[]});
  }
  const resellerDecision = path.match(/^\/api\/admin\/resellers\/([^/]+)$/);
  if (resellerDecision && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const status = d.status === "approved" ? "approved" : "rejected";
    await env.DB.prepare("UPDATE resellers SET status=?,approved_by=?,approved_at=CASE WHEN ?='approved' THEN datetime('now') ELSE approved_at END WHERE id=?").bind(status,user!.id,status,resellerDecision[1]).run();
    const reseller = await env.DB.prepare("SELECT user_id FROM resellers WHERE id=?").bind(resellerDecision[1]).first<{user_id:string}>();
    if (reseller) {
      await env.DB.prepare("UPDATE users SET role=?,updated_at=datetime('now') WHERE id=? AND role IN ('customer','reseller')").bind(status==="approved"?"reseller":"customer",reseller.user_id).run();
      await notify(env,reseller.user_id,status==="approved"?"อนุมัติตัวแทนแล้ว":"ผลการสมัครตัวแทน","สถานะคำขอของคุณ: "+status,"reseller","/account",true);
    }
    return json({ok:true,status});
  }
  if (path === "/api/my-products" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = await env.DB.prepare(
      "SELECT oi.id,oi.order_id,oi.product_id,oi.product_name,oi.product_category,oi.quantity,o.order_number,o.status,o.completed_at,"+
      "p.download_url,p.license_type,(SELECT dj.result_json FROM delivery_jobs dj WHERE dj.order_id=o.id AND dj.status='completed' ORDER BY dj.created_at DESC LIMIT 1) AS delivery_json "+
      "FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN products p ON p.id=oi.product_id "+
      "WHERE o.user_id=? AND o.payment_status='paid' AND o.status IN ('delivered','completed','game_completed','email_retrieved') ORDER BY o.completed_at DESC LIMIT 100"
    ).bind(user.id).all();
    return json({ok:true,items:rows.results||[]});
  }
  if (path === "/api/admin/inventory" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare(
      "SELECT p.id,p.sku,p.name,p.category,p.stock,p.delivery_type,p.is_active,"+
      "(SELECT COUNT(*) FROM product_licenses l WHERE l.product_id=p.id AND l.status='available') AS available_licenses,"+
      "(SELECT COUNT(*) FROM product_licenses l WHERE l.product_id=p.id AND l.status='delivered') AS delivered_licenses "+
      "FROM products p ORDER BY p.created_at DESC LIMIT 200"
    ).all();
    return json({ok:true,inventory:rows.results||[]});
  }
  if (path === "/api/admin/finance" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const [gross,refunds,unverified,pendingWallet,transactions] = await Promise.all([
      env.DB.prepare("SELECT COALESCE(SUM(total_amount),0) AS value FROM orders WHERE payment_status='paid'").first<{value:number}>(),
      env.DB.prepare("SELECT COALESCE(SUM(refund_amount),0) AS value FROM refund_claims WHERE status='refunded'").first<{value:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS value FROM payments WHERE status IN ('pending','submitted')").first<{value:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS value FROM wallet_transactions WHERE status='pending'").first<{value:number}>(),
      env.DB.prepare("SELECT wt.*,u.name,u.email FROM wallet_transactions wt JOIN users u ON u.id=wt.user_id ORDER BY wt.created_at DESC LIMIT 100").all()
    ]);
    return json({ok:true,summary:{gross:gross?.value||0,refunds:refunds?.value||0,net:(gross?.value||0)-(refunds?.value||0),unverified:unverified?.value||0,pendingWallet:pendingWallet?.value||0},transactions:transactions.results||[]});
  }
  if (path === "/api/admin/reports" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const [daily,category,topProducts] = await Promise.all([
      env.DB.prepare("SELECT date(created_at) AS day,COUNT(*) AS orders,COALESCE(SUM(total_amount),0) AS sales FROM orders WHERE payment_status='paid' AND created_at>=datetime('now','-30 days') GROUP BY date(created_at) ORDER BY day DESC").all(),
      env.DB.prepare("SELECT category,COUNT(*) AS orders,COALESCE(SUM(total_amount),0) AS sales FROM orders WHERE payment_status='paid' GROUP BY category").all(),
      env.DB.prepare("SELECT oi.product_name,SUM(oi.quantity) AS quantity,SUM(oi.total_price) AS sales FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.payment_status='paid' GROUP BY oi.product_id ORDER BY quantity DESC LIMIT 10").all()
    ]);
    return json({ok:true,daily:daily.results||[],byCategory:category.results||[],topProducts:topProducts.results||[]});
  }
  if (path === "/api/admin/settings" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT key,value,updated_at FROM app_settings ORDER BY key").all();
    return json({ok:true,settings:rows.results||[]});
  }
  if (path === "/api/admin/settings" && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const key = String(d.key||"").trim().slice(0,80);
    const value = String(d.value??"").slice(0,2000);
    if (!key) return fail("กรุณาระบุชื่อการตั้งค่า");
    await env.DB.prepare("INSERT INTO app_settings(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')").bind(key,value).run();
    await logActivity(env,user,"update_setting","setting",key,"แก้ไขการตั้งค่า "+key);
    return json({ok:true});
  }
  if (path === "/api/admin/notifications" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const rows = await env.DB.prepare("SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100").all();
    return json({ok:true,notifications:rows.results||[]});
  }
  if (path === "/api/admin/notifications" && method === "POST") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const title = String(d.title||"").trim().slice(0,120);
    const body = String(d.body||"").trim().slice(0,1000);
    if (!title || !body) return fail("กรุณากรอกหัวข้อและข้อความ");
    const targetRole = String(d.targetRole||"").trim();
    if (d.userId) {
      await notify(env,String(d.userId),title,body,"announcement",String(d.link||"")||null,true);
    } else {
      await env.DB.prepare("INSERT INTO notifications(id,user_id,target_role,title,body,type,link) VALUES(?,NULL,?,?,?,'announcement',?)").bind(id(),targetRole||null,title,body,String(d.link||"")||null).run();
    }
    await logActivity(env,user,"send_notification","notification",null,"ส่งประกาศ "+title);
    return json({ok:true},201);
  }
  if (path === "/api/reseller/wallet" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const [wallet,transactions] = await Promise.all([
      env.DB.prepare("SELECT balance FROM reseller_wallets WHERE user_id=?").bind(user.id).first<{balance:number}>(),
      env.DB.prepare("SELECT * FROM wallet_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all()
    ]);
    return json({ok:true,balance:wallet?.balance||0,transactions:transactions.results||[]});
  }
  if (path === "/api/reseller/topups" && method === "POST") {
    if (!user || user.role!=="reseller") return fail("เมนูนี้สำหรับตัวแทนที่ได้รับอนุมัติแล้ว",403);
    const d = await bodyJson(req);
    const amount = Math.max(1000,Math.floor(Number(d.amount)||0));
    const reference = id();
    await env.DB.prepare("INSERT INTO wallet_transactions(id,user_id,amount,type,status,reference_type,reference_id,note) VALUES(?,?,?,'topup','pending','topup_request',?,?)")
      .bind(reference,user.id,amount,reference,String(d.note||"ขอเติมเครดิตตัวแทน")).run();
    await notify(env,null,"มีคำขอเติมเครดิตตัวแทน",user.name+" ขอเติมเครดิต ฿"+(amount/100).toFixed(2),"wallet","/more");
    return json({ok:true,requestId:reference,status:"pending"},201);
  }
  if (path === "/api/reseller/withdrawals" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = await env.DB.prepare("SELECT * FROM wallet_transactions WHERE user_id=? AND type='withdrawal' ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
    return json({ok:true,withdrawals:rows.results||[]});
  }
  if (path === "/api/reseller/withdrawals" && method === "POST") {
    if (!user || user.role!=="reseller") return fail("เมนูนี้สำหรับตัวแทนที่ได้รับอนุมัติแล้ว",403);
    const d = await bodyJson(req);
    const amount = Math.max(1000,Math.floor(Number(d.amount)||0));
    const wallet = await env.DB.prepare("SELECT balance FROM reseller_wallets WHERE user_id=?").bind(user.id).first<{balance:number}>();
    const pending = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS value FROM wallet_transactions WHERE user_id=? AND type='withdrawal' AND status='pending'").bind(user.id).first<{value:number}>();
    if ((wallet?.balance||0)-(pending?.value||0)<amount) return fail("ยอดเครดิตไม่เพียงพอ",409);
    const requestId = id();
    await env.DB.prepare("INSERT INTO wallet_transactions(id,user_id,amount,type,status,reference_type,reference_id,note) VALUES(?,?,?,'withdrawal','pending','withdrawal_request',?,?)")
      .bind(requestId,user.id,amount,requestId,String(d.note||"ขอถอนเครดิต")).run();
    await notify(env,null,"มีคำขอถอนเครดิตตัวแทน",user.name+" ขอถอนเครดิต ฿"+(amount/100).toFixed(2),"wallet","/more");
    return json({ok:true,requestId,status:"pending"},201);
  }
  if (path === "/api/reseller/customers" && method === "GET") {
    if (!user) return fail("กรุณาเข้าสู่ระบบ",401);
    const rows = await env.DB.prepare(
      "SELECT DISTINCT u.id,u.name,u.email,o.order_number,o.total_amount,o.created_at FROM affiliate_profiles a "+
      "JOIN affiliate_visits v ON v.affiliate_id=a.id JOIN orders o ON o.id=v.converted_order_id "+
      "JOIN users u ON u.id=o.user_id WHERE a.user_id=? ORDER BY o.created_at DESC LIMIT 100"
    ).bind(user.id).all();
    return json({ok:true,customers:rows.results||[]});
  }
  const walletDecision = path.match(/^\/api\/admin\/wallet-transactions\/([^/]+)$/);
  if (walletDecision && method === "PATCH") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const d = await bodyJson(req);
    const status = d.status==="approved"?"approved":d.status==="rejected"?"rejected":"pending";
    const tx = await env.DB.prepare("SELECT id,user_id,amount,type,status FROM wallet_transactions WHERE id=?").bind(walletDecision[1]).first<{id:string;user_id:string;amount:number;type:string;status:string}>();
    if (!tx || tx.status!=="pending" || !["topup","withdrawal"].includes(tx.type)) return fail("ไม่พบคำขอหรือรายการนี้ถูกจัดการแล้ว",404);
    if (status==="approved") {
      const delta = tx.type==="withdrawal" ? -tx.amount : tx.amount;
      const wallet = await env.DB.prepare("SELECT balance FROM reseller_wallets WHERE user_id=?").bind(tx.user_id).first<{balance:number}>();
      if ((wallet?.balance||0)+delta<0) return fail("ยอดเครดิตไม่เพียงพอสำหรับการถอน",409);
      await env.DB.batch([
        env.DB.prepare("UPDATE reseller_wallets SET balance=balance+?,updated_at=datetime('now') WHERE user_id=?").bind(delta,tx.user_id),
        env.DB.prepare("UPDATE wallet_transactions SET status='approved' WHERE id=?").bind(tx.id)
      ]);
    } else {
      await env.DB.prepare("UPDATE wallet_transactions SET status=? WHERE id=?").bind(status,tx.id).run();
    }
    await notify(env,tx.user_id,status==="approved"?"คำขอเครดิตได้รับการอนุมัติ":"คำขอเครดิตไม่ได้รับการอนุมัติ","รายการ "+tx.type+" ฿"+(tx.amount/100).toFixed(2)+" : "+status,"wallet","/wallet",true);
    await logActivity(env,user,"review_wallet_transaction","wallet",tx.id,"จัดการคำขอ "+tx.type+" เป็น "+status);
    return json({ok:true,status});
  }
  if (path === "/api/admin/overview" && method === "GET") {
    if (!admin) return fail("ไม่มีสิทธิ์ดำเนินการ",403);
    const [members,orders,todaySales,pending,byCategory] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM orders").first<{n:number}>(),
      env.DB.prepare("SELECT COALESCE(SUM(total_amount),0) AS n FROM orders WHERE payment_status='paid' AND date(created_at)=date('now')").first<{n:number}>(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('pending_payment','payment_review','processing')").first<{n:number}>(),
      env.DB.prepare("SELECT category,COUNT(*) AS n FROM orders GROUP BY category").all()
    ]);
    return json({ok:true,members:members?.n||0,orders:orders?.n||0,todaySales:todaySales?.n||0,pending:pending?.n||0,byCategory:byCategory.results||[]});
  }
  return fail("ไม่พบ API endpoint",404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/__oauth-check" && request.method === "GET") {
      try { return await googleDiagnostic(env); }
      catch (error) { return new Response("OAuth check failed: " + (error instanceof Error ? error.message : "unknown"),{status:500}); }
    }
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request,env,ctx); }
      catch (error) {
        console.error("Member API error",error);
        return fail("ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",500);
      }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(scanAbnormalOrders(env));
  }
};