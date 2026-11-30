import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, BadgeCheck, Bell, BookOpen, Box, Boxes,
  CalendarClock, Check, CheckCircle2, ChevronRight, CircleAlert, Clock3, Copy, CreditCard, Download,
  FileText, Gift, Globe, Headphones, Home, LayoutDashboard, LifeBuoy, LogOut, MailCheck,
  Menu, Package, Percent, Plus, RefreshCw, Receipt, Search, Settings, ShieldCheck, ShoppingBag,
  ShoppingCart, Share2, Sparkles, Star, Store, Ticket, TrendingUp, Trophy, UserRound, Users, Wallet,
  X
} from "lucide-react";

type User = { id:string; name:string; email:string; avatar_url:string|null; role:string; member_tier:string; points_balance:number };
type Product = { id:string; name:string; description:string; category:string; price:number; reseller_price:number; flash_sale_price?:number|null; vip_discount_percent?:number; image_url?:string; stock:number|null; delivery_type:string };
type Order = { id:string; order_number:string; status:string; payment_status:string; total_amount:number; created_at:string; category?:string; item_count?:number };
type Page = "home"|"shop"|"orders"|"wallet"|"account"|"admin"|"admin-orders"|"admin-products"|"admin-members"|"more"|"coupons"|"points"|"vip"|"reviews"|"affiliate"|"affiliate-admin"|"flash-sales"|"tickets"|"refunds"|"activity"|"delivery"|"tracking"|"order-types"|"anomalies"|"reseller"|"my-products"|"notifications"|"inventory"|"finance"|"reseller-admin"|"support-admin"|"reports"|"settings"|"notifications-admin"|"reseller-wallet"|"reseller-sales"|"reseller-customers"|"reseller-promos"|"reseller-withdrawals";
type DialogState = { title:string; description?:string; fields?:Array<{name:string;label:string;placeholder?:string;type?:string;required?:boolean}>; submitLabel?:string; onSubmit?:(data:Record<string,string>)=>Promise<void> } | null;
const money = (value:number) => new Intl.NumberFormat("th-TH",{style:"currency",currency:"THB",maximumFractionDigits:2}).format((value||0)/100);
const dateText = (value:string) => new Date(value).toLocaleString("th-TH",{dateStyle:"medium",timeStyle:"short"});
const statusText:Record<string,string> = {pending_payment:"รอชำระเงิน",payment_review:"รอตรวจสอบ",paid:"ชำระเงินแล้ว",processing:"กำลังดำเนินการ",game_completed:"เติมเกมสำเร็จ",email_retrieved:"ดึงเมลเรียบร้อย",delivered:"ส่งมอบแล้ว",completed:"สำเร็จ",issue:"พบปัญหา",cancelled:"ยกเลิก",refund_pending:"รอคืนเงิน",refunded:"คืนเงินแล้ว"};
const statusTone = (status:string) => ["completed","delivered","game_completed","email_retrieved","paid"].includes(status)?"success":["issue","cancelled","refund_pending"].includes(status)?"danger":["pending_payment","payment_review","processing"].includes(status)?"warning":"neutral";
const categoryText:Record<string,string> = {app:"แอพพรีเมียม",game_topup:"เติมเกม",font:"ฟอนต์",mixed:"หลายประเภท"};
const featureGroups = [
  {title:"การขายและโปรโมชัน",items:[["coupons","คูปองส่วนลด",Ticket],["flash-sales","Flash Sale",Clock3],["reviews","รีวิวสินค้า",Star],["affiliate","ระบบ Affiliate",TrendingUp],["affiliate-admin","จัดการค่าคอมมิชชัน",Share2]]},
  {title:"สมาชิกและสิทธิประโยชน์",items:[["points","คะแนนสะสม",Gift],["vip","ระดับสมาชิก VIP",Trophy],["reseller","ระบบตัวแทน",Users]]},
  {title:"บริการลูกค้าและออเดอร์",items:[["tickets","ระบบ Ticket",Headphones],["refunds","คืนเงิน / เคลม",RefreshCw],["tracking","ติดตามสถานะเรียลไทม์",Activity],["order-types","แยกออเดอร์ตามประเภท",Boxes],["notifications","การแจ้งเตือนสมาชิก",Bell],["my-products","สินค้าของฉัน",Download]]},
  {title:"จัดการร้านค้า",items:[["inventory","จัดการสต็อก",Package],["finance","การเงินและธุรกรรม",Wallet],["reseller-admin","จัดการตัวแทน",Users],["support-admin","รายการ Support",LifeBuoy],["reports","รายงานยอดขาย",TrendingUp],["settings","ตั้งค่าระบบ",Settings],["notifications-admin","ประกาศและการแจ้งเตือน",MailCheck]]},
  {title:"เครื่องมือหลังบ้าน",items:[["activity","บันทึกกิจกรรม",FileText],["delivery","Auto Delivery",Download],["anomalies","แจ้งเตือนออเดอร์ผิดปกติ",CircleAlert]]},
  {title:"เครื่องมือตัวแทน",items:[["reseller-wallet","เครดิตตัวแทน",Wallet],["reseller-sales","ยอดขายและกำไร",TrendingUp],["reseller-customers","ลูกค้าที่แนะนำ",Users],["reseller-promos","ลิงก์และโปรโมชั่น",Percent],["reseller-withdrawals","ถอนเครดิต",ArrowUpRight]]}
] as const;
const adminNav:{id:Page;label:string;icon:typeof Home}[] = [
  {id:"admin",label:"ภาพรวม",icon:LayoutDashboard},{id:"admin-orders",label:"คำสั่งซื้อ",icon:Receipt},{id:"admin-products",label:"สินค้า",icon:Package},{id:"admin-members",label:"สมาชิก",icon:Users},{id:"more",label:"เมนูเพิ่ม",icon:Menu}
];
const memberNav:{id:Page;label:string;icon:typeof Home}[] = [
  {id:"home",label:"หน้าหลัก",icon:Home},{id:"shop",label:"ร้านค้า",icon:Store},{id:"orders",label:"คำสั่งซื้อ",icon:Receipt},{id:"wallet",label:"กระเป๋า",icon:Wallet},{id:"account",label:"บัญชี",icon:UserRound}
];

async function api<T=any>(path:string, init:RequestInit={}):Promise<T> {
  const response = await fetch(path,{...init,credentials:"same-origin",headers:{"content-type":"application/json",...(init.headers||{})}});
  const data: any = await response.json().catch(()=>({ok:false,error:"เกิดข้อผิดพลาด"}));
  if (!response.ok || data.ok===false) throw new Error(data.error||"ทำรายการไม่สำเร็จ");
  return data as T;
}

function Modal({dialog,onClose}:{dialog:DialogState;onClose:()=>void}) {
  const [values,setValues] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState(false);
  if (!dialog) return null;
  const submit = async (event:FormEvent) => {
    event.preventDefault(); setBusy(true);
    try { await dialog.onSubmit?.(values); onClose(); }
    finally { setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <form className="modal-card" role="dialog" aria-modal="true" onSubmit={submit}>
      <button type="button" className="icon-button modal-close" onClick={onClose} aria-label="ปิด"><X size={18}/></button>
      <div className="modal-mark"><Sparkles size={20}/></div>
      <h2>{dialog.title}</h2>
      {dialog.description && <p className="muted">{dialog.description}</p>}
      <div className="form-fields">{(dialog.fields||[]).map(field=><label key={field.name}>{field.label}
        <input required={field.required!==false} type={field.type||"text"} placeholder={field.placeholder||""} value={values[field.name]||""} onChange={e=>setValues(v=>({...v,[field.name]:e.target.value}))}/>
      </label>)}</div>
      {dialog.onSubmit && <button className="primary-button full" disabled={busy}>{busy?"กำลังบันทึก...":dialog.submitLabel||"บันทึกข้อมูล"}</button>}
    </form>
  </div>;
}

function Toast({message,onClose}:{message:string;onClose:()=>void}) {
  if (!message) return null;
  return <div className="toast"><CheckCircle2 size={18}/><span>{message}</span><button onClick={onClose} aria-label="ปิด"><X size={16}/></button></div>;
}

function OrderTrackingModal({orderId,onClose}:{orderId:string|null;onClose:()=>void}) {
  const [detail,setDetail] = useState<any|null>(null);
  const [error,setError] = useState("");
  useEffect(()=>{
    if(!orderId) return;
    let active = true;
    const load = async () => {
      try {
        const result = await api("/api/orders/"+orderId);
        if(active){setDetail(result);setError("");}
      } catch(e) {
        if(active) setError(e instanceof Error?e.message:"ไม่สามารถโหลดรายละเอียดออเดอร์ได้");
      }
    };
    void load();
    const timer = window.setInterval(()=>{void load();},5000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[orderId]);
  if(!orderId) return null;
  const order = detail?.order;
  const events = detail?.events||[];
  const items = detail?.items||[];
  const deliveries = detail?.deliveries||[];
  return <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section className="modal-card tracking-modal" role="dialog" aria-modal="true" aria-label="ติดตามคำสั่งซื้อ">
      <button type="button" className="icon-button modal-close" onClick={onClose} aria-label="ปิด"><X size={18}/></button>
      <div className="modal-mark"><Activity size={20}/></div>
      <span className="eyebrow">ORDER TRACKING</span>
      <h2>ติดตามคำสั่งซื้อ</h2>
      {error&&<p className="tracking-error">{error}</p>}
      {!order&&!error&&<div className="tracking-loading"><RefreshCw size={18}/> กำลังโหลดข้อมูลคำสั่งซื้อ...</div>}
      {order&&<>
        <div className="tracking-summary">
          <div><small>หมายเลขคำสั่งซื้อ</small><strong>{order.order_number}</strong></div>
          <div className="tracking-total"><small>ยอดรวม</small><strong>{money(order.total_amount)}</strong></div>
          <span className={"status-pill "+statusTone(order.status)}>{statusText[order.status]||order.status}</span>
        </div>
        <div className="tracking-section">
          <h3><Package size={16}/> รายการสินค้า</h3>
          {items.map((item:any)=><div className="tracking-item" key={item.id}>
            <div><strong>{item.product_name}</strong><small>{categoryText[item.product_category]||item.product_category} · {item.quantity} ชิ้น</small></div>
            <b>{money(item.total_price)}</b>
          </div>)}
        </div>
        <div className="tracking-section">
          <h3><Activity size={16}/> ความคืบหน้า</h3>
          {events.length? <div className="tracking-timeline">{events.map((event:any,index:number)=><div className="tracking-event" key={event.created_at+"-"+index}>
            <span className="tracking-event-dot">{index===events.length-1?<Check size={13}/>:<span/>}</span>
            <div><strong>{statusText[event.to_status]||event.to_status}</strong><small>{event.note||"อัปเดตสถานะคำสั่งซื้อ"} · {dateText(event.created_at)}</small></div>
          </div>)}</div>:<p className="muted">ยังไม่มีประวัติการเปลี่ยนสถานะ</p>}
        </div>
        {deliveries.length>0&&<div className="tracking-section"><h3><Download size={16}/> ข้อมูลส่งมอบ</h3>{deliveries.map((delivery:any)=><details className="tracking-delivery" key={delivery.id}><summary>ดูรายละเอียดการส่งมอบ · {dateText(delivery.completed_at||order.updated_at)}</summary><pre>{delivery.result_json||"ไม่มีรายละเอียด"}</pre></details>)}</div>}
        <p className="tracking-live"><span/> อัปเดตข้อมูลอัตโนมัติทุก 5 วินาที</p>
      </>}
      <button type="button" className="outline-button full" onClick={onClose}>ปิดหน้าต่าง</button>
    </section>
  </div>;
}



function LoginScreen() {
  return <main className="login-shell">
    <div className="login-brand"><div className="brand-mark"><Store size={25}/></div><span>member<span className="brand-dot">.</span></span></div>
    <section className="login-card">
      <div className="login-visual"><div className="visual-orbit orbit-one"/><div className="visual-orbit orbit-two"/><div className="visual-core"><ShoppingBag size={34}/></div><div className="visual-float float-one"><Package size={19}/></div><div className="visual-float float-two"><Gift size={18}/></div></div>
      <span className="eyebrow">DIGITAL STORE MEMBERSHIP</span>
      <h1>จัดการทุกการซื้อ<br/><span>ไว้ในที่เดียว</span></h1>
      <p className="muted">สมาชิกสำหรับแอพพรีเมียม เติมเกม และฟอนต์ พร้อมติดตามคำสั่งซื้อได้ตลอดเวลา</p>
      <a className="google-button" href="https://member.hr-phonixcenter.workers.dev/api/auth/google" target="_top" rel="noopener noreferrer"><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.24 5.48-4.69 7.18l7.19 5.59c4.2-3.88 7.54-9.58 7.54-17.24z"/><path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.93 23.93 0 0 0 0 24c0 3.87.93 7.52 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.19-5.58c-2 1.34-4.55 2.13-8.72 2.13-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>เข้าสู่ระบบด้วย Google</a>
      <div className="login-foot"><ShieldCheck size={15}/> เข้าสู่ระบบและสร้างบัญชีด้วย Google เท่านั้น</div>
    </section>
    <p className="login-legal">ปลอดภัย • เรียบง่าย • จัดการได้ทุกอุปกรณ์</p>
  </main>;
}

function StatCard({label,value,icon:Icon,sub,tone="blue"}:{label:string;value:string;icon:typeof Home;sub?:string;tone?:string}) {
  return <div className={"stat-card tone-"+tone}><div className="stat-top"><span>{label}</span><div className="stat-icon"><Icon size={19}/></div></div><strong>{value}</strong>{sub&&<small>{sub}</small>}</div>;
}

function Empty({title,sub,icon:Icon=Package}:{title:string;sub:string;icon?:typeof Home}) {
  return <div className="empty-state"><div><Icon size={25}/></div><strong>{title}</strong><p>{sub}</p></div>;
}

export default function App() {
  const [user,setUser] = useState<User|null>(null);
  const [booting,setBooting] = useState(true);
  const [page,setPage] = useState<Page>("home");
  const [products,setProducts] = useState<Product[]>([]);
  const [orders,setOrders] = useState<Order[]>([]);
  const [notifications,setNotifications] = useState<Array<Record<string,any>>>([]);
  const [stats,setStats] = useState<Record<string,number>>({});
  const [search,setSearch] = useState("");
  const [category,setCategory] = useState("all");
  const [orderCategory,setOrderCategory] = useState("all");
  const [dialog,setDialog] = useState<DialogState>(null);
  const [trackingOrder,setTrackingOrder] = useState<string|null>(null);
  const [toast,setToast] = useState("");
  const [loading,setLoading] = useState(false);
  const [cart,setCart] = useState<Record<string,number>>({});
  const [couponCode,setCouponCode] = useState("");
  const [pointsToUse,setPointsToUse] = useState("0");
  const [paymentMethod,setPaymentMethod] = useState("manual_transfer");
  const [featureRows,setFeatureRows] = useState<any[]>([]);
  const [featureLabel,setFeatureLabel] = useState("");
  const isAdmin = user?.role==="admin" || user?.role==="super_admin";
  const isReseller = user?.role==="reseller";

  const flash = useCallback((message:string)=>{setToast(message);window.setTimeout(()=>setToast(""),3000);},[]);
  const refresh = useCallback(async () => {
    const [me,prods] = await Promise.all([api("/api/me"),api("/api/products")]);
    setUser(me.user); setProducts(prods.products||[]);
    const [dashboard,orderList,notifs] = await Promise.all([api("/api/dashboard"),api("/api/orders"),api("/api/notifications")]);
    setStats(dashboard.stats||{}); setOrders(orderList.orders||[]); setNotifications(notifs.notifications||[]);
  },[]);
  useEffect(()=>{refresh().catch(()=>setUser(null)).finally(()=>setBooting(false));},[refresh]);
  useEffect(()=>{
    const params = new URLSearchParams(window.location.search);
    const queryCode = (params.get("ref")||"").trim().toUpperCase();
    if(queryCode) window.sessionStorage.setItem("member_referral_code",queryCode);
    const code = queryCode || window.sessionStorage.getItem("member_referral_code") || "";
    if(!code) return;
    const sentKey = "member_referral_sent_"+code;
    if(window.sessionStorage.getItem(sentKey)) return;
    window.sessionStorage.setItem(sentKey,"1");
    api("/api/affiliate/visit",{method:"POST",body:JSON.stringify({code})}).catch(()=>window.sessionStorage.removeItem(sentKey));
  },[]);
  useEffect(()=>{
    if (!user) return;
    const timer = window.setInterval(()=>{api("/api/orders").then(v=>setOrders(v.orders||[])).catch(()=>{});api("/api/notifications").then(v=>setNotifications(v.notifications||[])).catch(()=>{});},8000);
    return ()=>window.clearInterval(timer);
  },[user]);
  const loadFeature = useCallback(async (id:Page) => {
    const config:Record<string,{label:string;endpoint:string;key:string}> = {
      coupons:{label:"คูปองส่วนลด",endpoint:"/api/coupons",key:"coupons"},
      points:{label:"คะแนนสะสม",endpoint:"/api/points",key:"ledger"},
      vip:{label:"ระดับสมาชิก VIP",endpoint:"/api/vip",key:"tiers"},
      reviews:{label:"รีวิวสินค้า",endpoint:"/api/reviews",key:"reviews"},
      affiliate:{label:"ระบบ Affiliate",endpoint:"/api/affiliate",key:"profile"},
      "affiliate-admin":{label:"จัดการค่าคอมมิชชัน",endpoint:"/api/admin/affiliate-commissions",key:"commissions"},
      "flash-sales":{label:"Flash Sale",endpoint:"/api/flash-sales",key:"flashSales"},
      tickets:{label:"ระบบ Ticket",endpoint:"/api/tickets",key:"tickets"},
      refunds:{label:"คืนเงิน / เคลม",endpoint:"/api/refunds",key:"claims"},
      activity:{label:"บันทึกกิจกรรม",endpoint:"/api/admin/activity",key:"activities"},
      delivery:{label:"Auto Delivery",endpoint:"/api/admin/delivery-jobs",key:"jobs"},
      anomalies:{label:"ออเดอร์ผิดปกติ",endpoint:"/api/admin/anomalies",key:"anomalies"},
      reseller:{label:"ระบบตัวแทน",endpoint:"/api/reseller/summary",key:"sales"},
      "my-products":{label:"สินค้าของฉัน",endpoint:"/api/my-products",key:"items"},
      notifications:{label:"การแจ้งเตือน",endpoint:"/api/notifications",key:"notifications"},
      tracking:{label:"ติดตามสถานะออเดอร์",endpoint:"/api/orders",key:"orders"},
      "order-types":{label:"แยกออเดอร์ตามประเภท",endpoint:"/api/order-types",key:"categories"},
      inventory:{label:"จัดการสต็อก",endpoint:"/api/admin/inventory",key:"inventory"},
      finance:{label:"การเงินและธุรกรรม",endpoint:"/api/admin/finance",key:"transactions"},
      "reseller-admin":{label:"จัดการตัวแทน",endpoint:"/api/admin/resellers",key:"resellers"},
      "support-admin":{label:"รายการ Support",endpoint:"/api/tickets",key:"tickets"},
      reports:{label:"รายงานยอดขาย",endpoint:"/api/admin/reports",key:"daily"},
      settings:{label:"ตั้งค่าระบบ",endpoint:"/api/admin/settings",key:"settings"},
      "notifications-admin":{label:"ประกาศและการแจ้งเตือน",endpoint:"/api/admin/notifications",key:"notifications"},
      "reseller-wallet":{label:"เครดิตตัวแทน",endpoint:"/api/reseller/wallet",key:"transactions"},
      "reseller-sales":{label:"ยอดขายและกำไร",endpoint:"/api/reseller/summary",key:"sales"},
      "reseller-customers":{label:"ลูกค้าที่แนะนำ",endpoint:"/api/reseller/customers",key:"customers"},
      "reseller-promos":{label:"ลิงก์และโปรโมชั่น",endpoint:"/api/affiliate",key:"profile"},
      "reseller-withdrawals":{label:"ถอนเครดิต",endpoint:"/api/reseller/withdrawals",key:"withdrawals"}
    };
    const item = config[id];
    if (!item) return;
    setFeatureLabel(item.label);
    try {
      const result = await api(item.endpoint);
      const value = result[item.key];
      if (id==="reseller-wallet") setFeatureRows([{type:"เครดิตคงเหลือ",balance:result.balance,status:"available"},...(Array.isArray(value)?value:[])]);
      else if (id==="reseller-sales") setFeatureRows([{type:"สรุปยอดขายตัวแทน",count:result.sales?.count||0,total:result.sales?.total||0,status:"summary"}]);
       else if (id==="affiliate") setFeatureRows([{...(result.profile||{}),visits:result.visits||0,commission_total:result.commissions?.amount||0,commission_pending:result.commissions?.pending||0}]);
      else if (id==="finance") setFeatureRows([{type:"ยอดรับชำระรวม",amount:result.summary?.gross||0,status:"สรุป"},{type:"ยอดคืนเงิน",amount:result.summary?.refunds||0,status:"สรุป"},{type:"ยอดสุทธิ",amount:result.summary?.net||0,status:"สรุป"},...(Array.isArray(value)?value:[])]);
      else setFeatureRows(Array.isArray(value)?value:value?[value]:[]);
    } catch (error) { setFeatureRows([]); setFeatureLabel(item.label); }
  },[]);
  useEffect(()=>{if(["coupons","points","vip","reviews","affiliate","affiliate-admin","flash-sales","tickets","refunds","activity","delivery","anomalies","reseller","my-products","notifications","inventory","finance","reseller-admin","support-admin","reports","settings","notifications-admin","reseller-wallet","reseller-sales","reseller-customers","reseller-promos","reseller-withdrawals"].includes(page)){loadFeature(page);}},[page,loadFeature]);

  const go = (next:Page) => { setPage(next); setFeatureRows([]); };
  const addToCart = (productId:string) => setCart(v=>({...v,[productId]:Math.min(20,(v[productId]||0)+1)}));
  const cartItems = useMemo(()=>products.filter(p=>(cart[p.id]||0)>0),[products,cart]);
  const cartSubtotal = cartItems.reduce((sum,p)=>{const base=isReseller&&p.reseller_price>0?p.reseller_price:p.price;const salePrice=p.flash_sale_price!==null&&p.flash_sale_price!==undefined?Math.min(base,p.flash_sale_price):base;const price=!isReseller&&p.vip_discount_percent?Math.floor(salePrice*(100-p.vip_discount_percent)/100):salePrice;return sum+price*(cart[p.id]||0);},0);
  const cartTotal = Math.max(0,cartSubtotal-Math.min(Math.max(0,Number(pointsToUse)||0)*10,cartSubtotal));
  const placeOrder = async () => {
    if (!cartItems.length) return;
    setLoading(true);
    try {
      const result = await api("/api/orders",{method:"POST",body:JSON.stringify({items:cartItems.map(p=>({productId:p.id,quantity:cart[p.id]})),couponCode:couponCode.trim()||undefined,paymentMethod,pointsToUse:Math.max(0,Number(pointsToUse)||0)})});
      setCart({}); setCouponCode(""); setPointsToUse("0"); await refresh(); setPage("orders"); flash("สร้างคำสั่งซื้อ "+result.orderNumber+" แล้ว");
    } catch(e) { flash(e instanceof Error?e.message:"สร้างคำสั่งซื้อไม่สำเร็จ"); }
    finally {setLoading(false);}
  };
  const openProfileEdit = () => setDialog({title:"แก้ไขชื่อสมาชิก",description:"อีเมล Google ใช้เป็นตัวระบุบัญชีและไม่สามารถแก้ไขจากหน้านี้ได้",fields:[{name:"name",label:"ชื่อที่แสดง",placeholder:user?.name}],submitLabel:"บันทึกชื่อ",onSubmit:async d=>{await api("/api/profile",{method:"PATCH",body:JSON.stringify(d)});await refresh();flash("อัปเดตชื่อเรียบร้อย");}});
  const openTicket = () => setDialog({title:"เปิด Ticket ใหม่",description:"ส่งรายละเอียดให้ทีมงานตรวจสอบและตอบกลับ",fields:[{name:"subject",label:"หัวข้อ",placeholder:"เช่น เติมเกมยังไม่เข้า"},{name:"category",label:"ประเภท",placeholder:"order / payment / product / general"},{name:"message",label:"รายละเอียด",placeholder:"อธิบายปัญหาที่พบ"}],onSubmit:async d=>{await api("/api/tickets",{method:"POST",body:JSON.stringify(d)});flash("ส่ง Ticket แล้ว");}});
  const openTicketThread = async (ticket:any) => {
    try {
      const result = await api("/api/tickets/"+ticket.id+"/messages");
      const transcript = (result.messages||[]).map((message:any)=>message.sender_name+" · "+dateText(message.created_at)+"\n"+message.message).join("\n\n");
      setDialog({title:"Ticket "+ticket.ticket_number,description:transcript||"ยังไม่มีข้อความใน Ticket นี้",fields:[{name:"message",label:"ข้อความตอบกลับ",placeholder:"พิมพ์ข้อความถึงทีมงานหรือสมาชิก..."}],submitLabel:"ส่งข้อความ",onSubmit:async data=>{
        await api("/api/tickets/"+ticket.id+"/messages",{method:"POST",body:JSON.stringify(data)});
        await loadFeature("tickets");
        flash("ส่งข้อความตอบกลับแล้ว");
      }});
    } catch(e) { flash(e instanceof Error?e.message:"เปิด Ticket ไม่สำเร็จ"); }
  };
  const logout = async () => { await api("/api/auth/logout",{method:"POST",body:"{}"});setUser(null);setPage("home"); };
  const productDialog = () => setDialog({title:"เพิ่มสินค้าใหม่",description:"ราคาและสต็อกให้กรอกเป็นหน่วยสตางค์ เช่น 9900 = 99 บาท",fields:[{name:"name",label:"ชื่อสินค้า",required:true},{name:"category",label:"ประเภท (app / game_topup / font)",required:true},{name:"price",label:"ราคาปลีก (สตางค์)",type:"number"},{name:"reseller_price",label:"ราคาตัวแทน (สตางค์)",type:"number"},{name:"description",label:"รายละเอียด",required:false},{name:"delivery_type",label:"รูปแบบส่งมอบ (manual / auto / api)",required:false}],onSubmit:async d=>{await api("/api/products",{method:"POST",body:JSON.stringify({...d,price:Number(d.price),reseller_price:Number(d.reseller_price)})});await refresh();flash("เพิ่มสินค้าแล้ว");}});
  const openCoupon = () => setDialog({title:"สร้างคูปองส่วนลด",description:"ระบุ fixed สำหรับลดเป็นจำนวนเงิน หรือ percent สำหรับลดเป็นเปอร์เซ็นต์",fields:[{name:"code",label:"รหัสคูปอง"},{name:"title",label:"ชื่อแคมเปญ"},{name:"discountType",label:"ประเภทส่วนลด (fixed / percent)"},{name:"discountValue",label:"มูลค่าส่วนลด",type:"number"},{name:"minOrderAmount",label:"ยอดขั้นต่ำ (สตางค์)",type:"number",required:false}],onSubmit:async d=>{await api("/api/admin/coupons",{method:"POST",body:JSON.stringify(d)});await loadFeature("coupons");flash("สร้างคูปองแล้ว");}});
  const openFlashSale = () => setDialog({title:"สร้าง Flash Sale",fields:[{name:"title",label:"ชื่อแคมเปญ"},{name:"productId",label:"Product ID"},{name:"salePrice",label:"ราคาพิเศษ (สตางค์)",type:"number"},{name:"startsAt",label:"เริ่ม (YYYY-MM-DD HH:mm:ss)"},{name:"endsAt",label:"สิ้นสุด (YYYY-MM-DD HH:mm:ss)"}],onSubmit:async d=>{await api("/api/admin/flash-sales",{method:"POST",body:JSON.stringify(d)});await loadFeature("flash-sales");flash("สร้าง Flash Sale แล้ว");}}); 
  const openReview = () => setDialog({title:"เขียนรีวิวสินค้า",description:"รีวิวได้สำหรับสินค้าที่คุณเคยซื้อและชำระเงินแล้ว โดยต้องกรอก Product ID จากรายละเอียดสินค้า",fields:[{name:"productId",label:"Product ID"},{name:"rating",label:"คะแนน 1-5",type:"number"},{name:"title",label:"หัวข้อรีวิว",required:false},{name:"body",label:"รายละเอียดรีวิว",required:false}],onSubmit:async d=>{await api("/api/reviews",{method:"POST",body:JSON.stringify({...d,rating:Number(d.rating)})});await loadFeature("reviews");flash("ส่งรีวิวเพื่อรอตรวจสอบแล้ว");}});
  const openRefund = () => setDialog({title:"ยื่นคำขอคืนเงิน / เคลม",description:"ใช้ Order ID ของรายการที่ชำระเงินแล้ว ทีมงานจะตรวจสอบและแจ้งผลทางอีเมล",fields:[{name:"orderId",label:"Order ID"},{name:"reason",label:"สาเหตุ (เช่น not_received / incorrect / other)"},{name:"details",label:"รายละเอียดปัญหา"}],onSubmit:async d=>{await api("/api/refunds",{method:"POST",body:JSON.stringify(d)});await loadFeature("refunds");flash("ส่งคำขอเคลมแล้ว");}});
  const openAnnouncement = () => setDialog({title:"ส่งประกาศถึงสมาชิก",fields:[{name:"title",label:"หัวข้อประกาศ"},{name:"body",label:"ข้อความประกาศ"},{name:"targetRole",label:"ส่งถึง (เว้นว่างเพื่อส่งทุกคน)",required:false}],onSubmit:async d=>{await api("/api/admin/notifications",{method:"POST",body:JSON.stringify(d)});await loadFeature("notifications-admin");flash("บันทึกประกาศแล้ว");}});

  const changeOrderStatus = async (orderId:string,status:string) => {
    await api("/api/admin/orders/"+orderId+"/status",{method:"PATCH",body:JSON.stringify({status})});
    await refresh(); flash("อัปเดตสถานะคำสั่งซื้อแล้ว");
  };

  if (booting) return <div className="boot-screen"><div className="brand-mark"><Store size={24}/></div><span>กำลังเตรียมพื้นที่สมาชิก...</span></div>;
  if (!user) return <LoginScreen/>;

  const unread = notifications.filter(n=>!n.read_at).length;
  const pageTitle:Record<Page,string> = {home:"ภาพรวมบัญชี",shop:"เลือกซื้อสินค้า",orders:"คำสั่งซื้อของฉัน",wallet:"กระเป๋าและคะแนน",account:"บัญชีสมาชิก",admin:"ภาพรวมร้านค้า","admin-orders":"จัดการคำสั่งซื้อ","admin-products":"จัดการสินค้า","admin-members":"จัดการสมาชิก",more:"เมนูทั้งหมด",coupons:"คูปองส่วนลด",points:"คะแนนสะสม",vip:"สมาชิก VIP",reviews:"รีวิวสินค้า",affiliate:"Affiliate","affiliate-admin":"จัดการค่าคอมมิชชัน","flash-sales":"Flash Sale",tickets:"ระบบ Ticket",refunds:"คืนเงิน / เคลม",activity:"บันทึกกิจกรรม",delivery:"Auto Delivery",tracking:"ติดตามสถานะ", "order-types":"แยกออเดอร์ตามประเภท",anomalies:"ออเดอร์ผิดปกติ",reseller:"ระบบตัวแทน","my-products":"สินค้าของฉัน","notifications":"การแจ้งเตือน","inventory":"จัดการสต็อก","finance":"การเงินและธุรกรรม","reseller-admin":"จัดการตัวแทน","support-admin":"รายการ Support","reports":"รายงานยอดขาย","settings":"ตั้งค่าระบบ","notifications-admin":"ประกาศและการแจ้งเตือน","reseller-wallet":"เครดิตตัวแทน","reseller-sales":"ยอดขายและกำไร","reseller-customers":"ลูกค้าที่แนะนำ","reseller-promos":"ลิงก์และโปรโมชั่น","reseller-withdrawals":"ถอนเครดิต"};
  const bottomNav = isAdmin ? adminNav : memberNav;

  return <div className="app-shell">
    <header className="topbar">
      <button className="brand-small" onClick={()=>go(isAdmin?"admin":"home")}><span className="brand-mark mini"><Store size={18}/></span><span>member<span className="brand-dot">.</span></span></button>
      <div className="topbar-right">
        <button className="icon-button notification-button" onClick={()=>go("account")} aria-label="การแจ้งเตือน"><Bell size={19}/>{unread>0&&<i/>}</button>
        <button className="user-chip" onClick={()=>go("account")}><img src={user.avatar_url||"https://placehold.co/64x64/e8f2fb/5c86ab?text=M"} alt="โปรไฟล์"/><span>{user.name}</span><ChevronRight size={14}/></button>
      </div>
    </header>
    <main className="main-content">
      <div className="page-heading"><div><span className="eyebrow">{isAdmin?"STORE CONTROL":"MEMBER SPACE"}</span><h1>{pageTitle[page]}</h1></div><div className="heading-date"><CalendarClock size={15}/>{new Date().toLocaleDateString("th-TH",{dateStyle:"long"})}</div></div>

      {page==="home" && <div className="page-stack">
        {isAdmin ? <>
          <section className="welcome-panel"><div><span className="welcome-tag"><ShieldCheck size={14}/> ADMIN WORKSPACE</span><h2>ยินดีต้อนรับ, {user.name}</h2><p>จัดการร้านค้าและติดตามการดำเนินงานทั้งหมดได้จากที่นี่</p></div><div className="welcome-graphic"><Store size={62}/></div></section>
          <div className="stats-grid"><StatCard label="สมาชิกทั้งหมด" value={(stats.members||0).toLocaleString("th-TH")} icon={Users} tone="blue"/><StatCard label="ออเดอร์วันนี้" value={(stats.todayOrders||0).toLocaleString("th-TH")} icon={Receipt} tone="cream"/><StatCard label="ยอดขายวันนี้" value={money(stats.todaySales||0)} icon={TrendingUp} tone="mint"/><StatCard label="รอดำเนินการ" value={(stats.pending||0).toLocaleString("th-TH")} icon={Clock3} tone="peach"/></div>
          <section className="section-card"><div className="section-heading"><div><h2>งานที่ต้องจัดการ</h2><p>ทางลัดสำหรับแอดมิน</p></div><button className="text-button" onClick={()=>go("more")}>ดูทั้งหมด <ArrowRight size={15}/></button></div><div className="quick-grid">{[{label:"คำสั่งซื้อใหม่",icon:Receipt,page:"admin-orders" as Page},{label:"เพิ่มสินค้า",icon:Package,page:"admin-products" as Page},{label:"สมาชิก",icon:Users,page:"admin-members" as Page},{label:"ออเดอร์ผิดปกติ",icon:CircleAlert,page:"anomalies" as Page}].map(item=><button className="quick-tile" key={item.label} onClick={()=>go(item.page)}><item.icon size={20}/><span>{item.label}</span><ChevronRight size={15}/></button>)}</div></section>
        </> : <>
          <section className="welcome-panel"><div><span className="welcome-tag"><BadgeCheck size={14}/> {user.member_tier.toUpperCase()} MEMBER</span><h2>สวัสดี, {user.name}</h2><p>ทุกการซื้อและสิทธิพิเศษของคุณอยู่ที่นี่แล้ว</p><button className="light-button" onClick={()=>go("shop")}>เลือกซื้อสินค้า <ArrowRight size={16}/></button></div><div className="welcome-graphic"><ShoppingBag size={62}/></div></section>
          <div className="stats-grid"><StatCard label="คำสั่งซื้อทั้งหมด" value={String(stats.orders||0)} icon={Receipt} tone="blue"/><StatCard label="ยอดซื้อสะสม" value={money(stats.spend||0)} icon={Wallet} tone="cream"/><StatCard label="คะแนนสะสม" value={(user.points_balance||0).toLocaleString("th-TH")} icon={Gift} tone="mint"/><StatCard label="แจ้งเตือนใหม่" value={String(stats.unread||unread)} icon={Bell} tone="peach"/></div>
          <section className="section-card"><div className="section-heading"><div><h2>คำสั่งซื้อล่าสุด</h2><p>ตรวจสอบความคืบหน้าของรายการ</p></div><button className="text-button" onClick={()=>go("orders")}>ทั้งหมด <ArrowRight size={15}/></button></div>{orders.slice(0,3).length===0?<Empty title="ยังไม่มีคำสั่งซื้อ" sub="เริ่มเลือกสินค้าจากร้านค้าเพื่อให้รายการแสดงที่นี่"/>:<div className="order-list">{orders.slice(0,3).map(o=><OrderRow key={o.id} order={o}/>)}</div>}</section>
        </>}
      </div>}

      {page==="shop" && <div className="page-stack">
        <section className="shop-toolbar"><div className="search-box"><Search size={18}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ค้นหาสินค้า แอพ เกม หรือฟอนต์"/></div><div className="category-tabs">{[["all","ทั้งหมด"],["app","แอพพรีเมียม"],["game_topup","เติมเกม"],["font","ฟอนต์"]].map(([key,label])=><button key={key} className={category===key?"active":""} onClick={()=>setCategory(key)}>{label}</button>)}</div></section>
        <div className="product-grid">{products.filter(p=>(category==="all"||p.category===category)&&(!search||p.name.toLowerCase().includes(search.toLowerCase()))).map(p=><article className="product-card" key={p.id}><div className="product-cover">{p.image_url?<img src={p.image_url} alt={p.name}/>:<div className={"product-placeholder "+p.category}><Package size={30}/></div>}<span>{categoryText[p.category]||p.category}</span></div><div className="product-info"><h3>{p.name}</h3><p>{p.description||"สินค้าดิจิทัลสำหรับสมาชิก"}</p><div className="product-bottom"><div><strong>{money(!isReseller&&p.vip_discount_percent?Math.floor((p.flash_sale_price!==null&&p.flash_sale_price!==undefined?Math.min(p.price,p.flash_sale_price):p.price)*(100-p.vip_discount_percent)/100):(p.flash_sale_price!==null&&p.flash_sale_price!==undefined?Math.min(isReseller&&p.reseller_price>0?p.reseller_price:p.price,p.flash_sale_price):(isReseller&&p.reseller_price>0?p.reseller_price:p.price)))}</strong>{p.flash_sale_price!==null&&p.flash_sale_price!==undefined&&<small className="sale-label">FLASH SALE</small>}<small>{p.stock===null?"สินค้าพร้อมส่ง":"คงเหลือ "+p.stock+" ชิ้น"}</small></div><button className="add-button" onClick={()=>addToCart(p.id)} aria-label="เพิ่มลงตะกร้า"><Plus size={19}/></button></div></div></article>)}</div>
        {products.length===0&&<Empty title="ยังไม่มีสินค้าในร้าน" sub="เมื่อแอดมินเพิ่มสินค้า รายการจะแสดงที่นี่" icon={Store}/>}
        {cartItems.length>0&&<div className="cart-bar"><input className="cart-coupon" aria-label="รหัสคูปองส่วนลด" value={couponCode} onChange={e=>setCouponCode(e.target.value)} placeholder="รหัสคูปอง (ถ้ามี)"/>{(user.points_balance||0)>0&&<input className="cart-points" type="number" min="0" max={user.points_balance} step="100" aria-label="ใช้คะแนนสะสม" value={pointsToUse} onChange={e=>setPointsToUse(e.target.value)} placeholder={"ใช้คะแนน (มี "+user.points_balance+")"}/>}{isReseller&&<select className="payment-select" value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)} aria-label="วิธีชำระเงิน"><option value="manual_transfer">โอนเงิน / ชำระปกติ</option><option value="reseller_wallet">เครดิตตัวแทน</option></select>}<div><small>{cartItems.length} รายการ · คะแนน 100 = 10 บาท</small><strong>{money(cartTotal)}</strong></div><button className="primary-button" disabled={loading} onClick={placeOrder}>{loading?"กำลังส่งคำสั่งซื้อ":"สั่งซื้อสินค้า"} <ArrowRight size={16}/></button></div>}
      </div>}

      {page==="orders" && <div className="page-stack"><div className="filter-strip"><span><RefreshCw size={14}/> อัปเดตสถานะอัตโนมัติทุก 8 วินาที</span><span>{orders.length} รายการ</span></div><section className="section-card"><div className="order-list">{orders.map(o=><OrderRow key={o.id} order={o} onTrack={()=>setTrackingOrder(o.id)}/>)}</div>{orders.length===0&&<Empty title="ไม่พบคำสั่งซื้อ" sub="เมื่อคุณสั่งซื้อสินค้า รายการจะแสดงตรงนี้" icon={Receipt}/>}</section></div>}

      {page==="wallet" && <div className="page-stack"><section className="balance-panel"><span>คะแนนสะสมของคุณ</span><strong>{(user.points_balance||0).toLocaleString("th-TH")} <small>คะแนน</small></strong><p>สะสมจากคำสั่งซื้อที่สำเร็จและแลกสิทธิพิเศษตามระดับสมาชิก</p><button className="light-button" onClick={()=>go("points")}>ดูประวัติคะแนน <ArrowRight size={15}/></button></section>{isReseller&&<section className="section-card"><div className="section-heading"><h2>พื้นที่ตัวแทน</h2><button className="text-button" onClick={()=>go("reseller")}>ภาพรวม</button></div><div className="quick-grid">{[{label:"เครดิตตัวแทน",icon:Wallet,page:"reseller-wallet" as Page},{label:"ยอดขายและกำไร",icon:TrendingUp,page:"reseller-sales" as Page},{label:"ลูกค้าที่แนะนำ",icon:Users,page:"reseller-customers" as Page},{label:"ถอนเครดิต",icon:ArrowUpRight,page:"reseller-withdrawals" as Page},{label:"ลิงก์โปรโมชั่น",icon:Percent,page:"reseller-promos" as Page}].map(x=><button className="quick-tile" key={x.label} onClick={()=>go(x.page)}><x.icon size={20}/><span>{x.label}</span><ChevronRight size={15}/></button>)}</div></section>}<div className="quick-grid">{[{label:"ระดับ VIP",icon:Trophy,page:"vip" as Page},{label:"คูปองของฉัน",icon:Ticket,page:"coupons" as Page},{label:"Affiliate",icon:TrendingUp,page:"affiliate" as Page},{label:"คืนเงิน / เคลม",icon:RefreshCw,page:"refunds" as Page}].map(x=><button className="quick-tile" key={x.label} onClick={()=>go(x.page)}><x.icon size={20}/><span>{x.label}</span><ChevronRight size={15}/></button>)}</div></div>}

      {page==="account" && <div className="page-stack"><section className="profile-card"><img src={user.avatar_url||"https://placehold.co/80x80/e8f2fb/5c86ab?text=M"} alt="โปรไฟล์"/><div><strong>{user.name}</strong><span>{user.email}</span><small>{user.role==="admin"||user.role==="super_admin"?"ผู้ดูแลระบบ":user.role==="reseller"?"ตัวแทนจำหน่าย":"สมาชิก "+user.member_tier}</small></div><button className="icon-button" onClick={openProfileEdit}><Settings size={18}/></button></section>
        <section className="section-card"><div className="section-heading"><div><h2>จัดการบัญชี</h2><p>ข้อมูลสมาชิกและการบริการ</p></div></div><div className="settings-list">
          <SettingRow icon={UserRound} label="แก้ไขชื่อที่แสดง" onClick={openProfileEdit}/>
          <SettingRow icon={Download} label="สินค้าของฉัน / ดาวน์โหลด" onClick={()=>go("my-products")}/>
          {isReseller&&<SettingRow icon={Wallet} label="เติมเครดิตตัวแทน" onClick={()=>setDialog({title:"ขอเติมเครดิตตัวแทน",description:"ส่งคำขอเติมเครดิตเพื่อให้แอดมินตรวจสอบและอนุมัติ",fields:[{name:"amount",label:"จำนวนเงิน (บาท)",type:"number"},{name:"note",label:"หมายเหตุ",required:false}],onSubmit:async d=>{await api("/api/reseller/topups",{method:"POST",body:JSON.stringify({amount:Math.round(Number(d.amount)*100),note:d.note})});flash("ส่งคำขอเติมเครดิตแล้ว");}})}/>}
          {isReseller&&<SettingRow icon={ArrowUpRight} label="ขอถอนเครดิตตัวแทน" onClick={()=>setDialog({title:"ขอถอนเครดิต",description:"คำขอถอนจะรอแอดมินตรวจสอบก่อนโอนเงินจริง",fields:[{name:"amount",label:"จำนวนเงิน (บาท)",type:"number"},{name:"note",label:"บัญชีรับเงิน / หมายเหตุ"}],onSubmit:async d=>{await api("/api/reseller/withdrawals",{method:"POST",body:JSON.stringify({amount:Math.round(Number(d.amount)*100),note:d.note})});flash("ส่งคำขอถอนเครดิตแล้ว");}})}/>}
          <SettingRow icon={Bell} label="กล่องแจ้งเตือน" onClick={()=>go("notifications")}/>
          <SettingRow icon={Activity} label="ติดตามสถานะออเดอร์" onClick={()=>go("tracking")}/>
          <SettingRow icon={Star} label="รีวิวสินค้า" onClick={()=>go("reviews")}/>
          <SettingRow icon={Clock3} label="Flash Sale" onClick={()=>go("flash-sales")}/>
          <SettingRow icon={Bell} label={"การแจ้งเตือน ("+unread+" รายการใหม่)"} onClick={()=>setDialog({title:"การแจ้งเตือนล่าสุด",description:notifications.slice(0,5).map(n=>n.title+" — "+n.body).join("\n")||"ไม่มีรายการแจ้งเตือน",submitLabel:"อ่านแล้ว",onSubmit:async()=>{for(const n of notifications.filter(v=>!v.read_at)) await api("/api/notifications/"+n.id+"/read",{method:"POST",body:"{}"});await refresh();}})}/>
          <SettingRow icon={Trophy} label="ระดับสมาชิก VIP" onClick={()=>go("vip")}/>
          <SettingRow icon={Gift} label="คะแนนสะสม" onClick={()=>go("points")}/>
          <SettingRow icon={Ticket} label="คูปองส่วนลด" onClick={()=>go("coupons")}/>
          <SettingRow icon={Headphones} label="ติดต่อแอดมิน / Ticket" onClick={openTicket}/>
          <SettingRow icon={RefreshCw} label="ขอคืนเงิน / แจ้งเคลม" onClick={()=>go("refunds")}/>
          <SettingRow icon={TrendingUp} label="ระบบ Affiliate" onClick={()=>go("affiliate")}/>
          <SettingRow icon={Users} label="สมัครเป็นตัวแทนจำหน่าย" onClick={async()=>{await api("/api/reseller/apply",{method:"POST",body:"{}"});flash("ส่งคำขอสมัครตัวแทนแล้ว");}}/>
          <SettingRow icon={LogOut} label="ออกจากระบบ" danger onClick={logout}/>
        </div></section></div>}

      {page==="admin" && <div className="page-stack"><section className="welcome-panel"><div><span className="welcome-tag"><ShieldCheck size={14}/> ADMIN CONTROL</span><h2>จัดการร้านค้าได้ง่ายขึ้น</h2><p>คำสั่งซื้อ สมาชิก และสินค้าในระบบเดียว</p></div><div className="welcome-graphic"><LayoutDashboard size={62}/></div></section><div className="stats-grid"><StatCard label="ยอดขายวันนี้" value={money(stats.todaySales||0)} icon={TrendingUp}/><StatCard label="ออเดอร์วันนี้" value={String(stats.todayOrders||0)} icon={Receipt} tone="cream"/><StatCard label="สมาชิกทั้งหมด" value={String(stats.members||0)} icon={Users} tone="mint"/><StatCard label="รอดำเนินการ" value={String(stats.pending||0)} icon={Clock3} tone="peach"/></div><div className="quick-grid">{[{label:"จัดการออเดอร์",icon:Receipt,page:"admin-orders" as Page},{label:"เพิ่มสินค้า",icon:Plus,page:"admin-products" as Page},{label:"สมาชิกทั้งหมด",icon:Users,page:"admin-members" as Page},{label:"ฟังก์ชันทั้งหมด",icon:Boxes,page:"more" as Page}].map(x=><button key={x.label} className="quick-tile" onClick={()=>go(x.page)}><x.icon size={20}/><span>{x.label}</span><ChevronRight size={15}/></button>)}</div></div>}

      {page==="admin-orders" && <div className="page-stack"><div className="filter-strip"><span>{orders.length} คำสั่งซื้อ</span><span>แยกประเภทสินค้าได้</span></div><section className="section-card"><div className="category-tabs order-category-tabs">{[["all","ทั้งหมด"],["app","แอพ"],["game_topup","เติมเกม"],["font","ฟอนต์"],["mixed","หลายประเภท"]].map(([key,label])=><button key={key} className={orderCategory===key?"active":""} onClick={()=>setOrderCategory(key)}>{label}</button>)}</div><div className="order-list">{orders.filter(o=>orderCategory==="all"||o.category===orderCategory).map(o=><div className="admin-order" key={o.id}><OrderRow order={o}/><div className="admin-order-actions"><select defaultValue={o.status} onChange={e=>changeOrderStatus(o.id,e.target.value)}>{Object.entries(statusText).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><button className="outline-button small" onClick={()=>api("/api/admin/orders/"+o.id+"/deliver",{method:"POST",body:JSON.stringify({note:"ส่งมอบโดยแอดมิน"})}).then(()=>refresh()).then(()=>flash("ส่งมอบสินค้าแล้ว")).catch(e=>flash(e.message))}>ส่งมอบสินค้า</button></div></div>)}</div>{orders.filter(o=>orderCategory==="all"||o.category===orderCategory).length===0&&<Empty title="ไม่พบคำสั่งซื้อในหมวดนี้" sub="ออเดอร์ประเภทนี้จะแสดงเมื่อมีการสั่งซื้อ"/>}</section></div>}

      {page==="admin-products" && <div className="page-stack"><div className="section-heading"><div><h2>รายการสินค้า</h2><p>แอพพรีเมียม • เติมเกม • ฟอนต์</p></div><button className="primary-button" onClick={productDialog}><Plus size={16}/> เพิ่มสินค้า</button></div><section className="section-card"><div className="product-admin-list">{products.map(p=><div className="product-admin-row" key={p.id}><div className="mini-product"><Package size={18}/></div><div className="grow"><strong>{p.name}</strong><small>{categoryText[p.category]} · {p.delivery_type==="auto"?"อัตโนมัติ":"แอดมินดำเนินการ"}</small></div><b>{money(p.price)}</b></div>)}</div>{products.length===0&&<Empty title="ยังไม่มีสินค้า" sub="เพิ่มสินค้าใหม่เพื่อเริ่มเปิดร้าน"/>}</section></div>}

      {page==="admin-members" && <div className="page-stack"><section className="section-card"><h2>ภาพรวมสมาชิก</h2><p className="muted">จัดการบทบาทสมาชิกและระดับ VIP ผ่าน API หลังบ้าน</p><div className="quick-grid"><StatCard label="สมาชิกทั้งหมด" value={String(stats.members||0)} icon={Users}/><StatCard label="ระดับ VIP" value="4 ระดับ" icon={Trophy}/></div></section><button className="outline-button full" onClick={()=>go("vip")}>จัดการระดับ VIP <ArrowRight size={15}/></button></div>}

      {page==="more" && <div className="page-stack">{featureGroups.map(group=><section className="section-card" key={group.title}><div className="section-heading"><h2>{group.title}</h2></div><div className="feature-grid">{group.items.map(([id,label,Icon])=><button key={id} className="feature-tile" onClick={()=>go(id as Page)}><span className="feature-icon"><Icon size={20}/></span><span>{label}</span><ChevronRight size={15}/></button>)}</div></section>)}</div>}

      {["coupons","points","vip","reviews","affiliate","flash-sales","tickets","refunds","activity","delivery","anomalies","reseller","tracking","order-types","my-products","notifications","inventory","finance","reseller-admin","support-admin","reports","settings","notifications-admin","reseller-wallet","reseller-sales","reseller-customers","reseller-promos","reseller-withdrawals"].includes(page) && <FeaturePage page={page} rows={featureRows} label={featureLabel||pageTitle[page]} isAdmin={!!isAdmin} onTicket={openTicket} onTicketThread={openTicketThread} onCoupon={openCoupon} onFlash={openFlashSale} onReview={openReview} onRefund={openRefund} onAnnounce={openAnnouncement} onRefresh={()=>loadFeature(page)} onGo={go} onToast={flash}/>}
    </main>
    <nav className="bottom-nav" aria-label="เมนูหลัก">{bottomNav.map(item=><button key={item.id} className={page===item.id?"active":""} onClick={()=>go(item.id)}><item.icon size={20}/><span>{item.label}</span></button>)}</nav>
    <OrderTrackingModal orderId={trackingOrder} onClose={()=>setTrackingOrder(null)}/>
    <Modal dialog={dialog} onClose={()=>setDialog(null)}/>
    <Toast message={toast} onClose={()=>setToast("")}/>
  </div>;
}

function OrderRow({order,onTrack}:{order:Order;onTrack?:()=>void}) {
  return <div className="order-row"><div className="order-mark"><Receipt size={18}/></div><div className="order-main"><strong>{order.order_number}</strong><small>{dateText(order.created_at)} · {order.item_count||1} รายการ</small></div><div className="order-end"><span className={"status-pill "+statusTone(order.status)}>{statusText[order.status]||order.status}</span><strong>{money(order.total_amount)}</strong></div>{onTrack&&<button className="icon-button" onClick={onTrack}><ChevronRight size={17}/></button>}</div>;
}
function SettingRow({icon:Icon,label,onClick,danger=false}:{icon:typeof Home;label:string;onClick:()=>void;danger?:boolean}) {
  return <button className={"setting-row "+(danger?"danger":"")} onClick={onClick}><Icon size={18}/><span>{label}</span><ChevronRight size={16}/></button>;
}

function FeaturePage({page,rows,label,isAdmin,onTicket,onTicketThread,onCoupon,onFlash,onReview,onRefund,onAnnounce,onRefresh,onGo,onToast}:{page:Page;rows:any[];label:string;isAdmin:boolean;onTicket:()=>void;onTicketThread:(ticket:any)=>void;onCoupon:()=>void;onFlash:()=>void;onReview:()=>void;onRefund:()=>void;onAnnounce:()=>void;onRefresh:()=>void;onGo:(p:Page)=>void;onToast:(s:string)=>void}) {
  const desc:Record<string,string> = {
    coupons:"สร้างและจัดการรหัสส่วนลด รวมถึงดูจำนวนครั้งที่ใช้งาน",points:"ดูคะแนนสะสมและประวัติการได้รับหรือใช้คะแนน",vip:"กำหนดระดับ Bronze, Silver, Gold และ Platinum ตามยอดซื้อสะสม",reviews:"รีวิวสินค้าจะแสดงหลังตรวจสอบและอนุมัติ",affiliate:"ลิงก์แนะนำสินค้าและติดตามยอดผู้เข้าชม","affiliate-admin":"ตรวจสอบ อนุมัติ และบันทึกสถานะการจ่ายค่าคอมมิชชันให้ตัวแทน Affiliate", "flash-sales":"กำหนดช่วงเวลาและราคาพิเศษของสินค้า",tickets:"ติดตามการแจ้งปัญหาและการตอบกลับจากแอดมิน",refunds:"ตรวจสอบคำขอคืนเงินและเคลมสินค้า",activity:"บันทึกการเปลี่ยนแปลงของแอดมินและรายการสำคัญ",delivery:"งานส่งมอบสินค้าอัตโนมัติและประวัติการดำเนินการ",anomalies:"ค้นหาออเดอร์ที่ค้างเกินเวลาที่กำหนด",reseller:"ดูเครดิต รายได้ และสถานะตัวแทน",tracking:"สถานะออเดอร์จะรีเฟรชอัตโนมัติในหน้าคำสั่งซื้อ", "order-types":"คำสั่งซื้อแยกตามหมวดแอพ เติมเกม และฟอนต์","my-products":"สินค้าดิจิทัลที่ได้รับแล้วและรายการดาวน์โหลด","notifications":"กล่องแจ้งเตือนคำสั่งซื้อและข่าวสาร","inventory":"ดูจำนวนสต็อก โค้ด License และสินค้าใกล้หมด","finance":"สรุปยอดขาย ธุรกรรมตัวแทน และคำขอที่รอตรวจสอบ","reseller-admin":"ตรวจสอบและอนุมัติตัวแทนจำหน่าย","support-admin":"ติดตาม Ticket และประวัติการติดต่อ","reports":"ยอดขายตามวัน ประเภทสินค้า และสินค้าขายดี","settings":"ตั้งค่าชื่อร้าน อีเมล และค่าการทำงานของระบบ","notifications-admin":"ส่งประกาศและแจ้งเตือนให้สมาชิก","reseller-wallet":"ดูเครดิตและประวัติเติมเงิน/ใช้เครดิต","reseller-sales":"ดูยอดขายและธุรกรรมที่เกี่ยวข้องกับตัวแทน","reseller-customers":"รายชื่อลูกค้าที่มาจากลิงก์แนะนำ","reseller-promos":"ดูรหัสแนะนำและลิงก์ Affiliate","reseller-withdrawals":"ยื่นคำขอถอนเครดิตและติดตามสถานะ"
  };
  const adminOnly = ["flash-sales","affiliate-admin","activity","delivery","anomalies","inventory","finance","reseller-admin","support-admin","reports","settings","notifications-admin"].includes(page);
  const data = Array.isArray(rows)?rows:[];
  const showRows = data.length>0;
  const newAction = () => {
    if(page==="coupons")onCoupon();
    else if(page==="flash-sales")onFlash();
    else if(page==="tickets")onTicket();
    else if(page==="refunds")onRefund();
    else if(page==="reviews")onReview();
    else if(page==="notifications-admin")onAnnounce();
    else if(page==="reseller")api("/api/reseller/apply",{method:"POST",body:"{}"}).then(()=>onToast("ส่งคำขอสมัครตัวแทนแล้ว")).catch(e=>onToast(e.message));
    else if(page==="reseller-wallet")onToast("กรุณาเลือกคำขอเติมเครดิตจากฝ่ายตัวแทน");
    else if(page==="reseller-withdrawals")onToast("ใช้ปุ่มถอนเครดิตหลังตรวจสอบยอดคงเหลือ");
    else onToast("ฟังก์ชันนี้พร้อมเชื่อมต่อการตั้งค่าจากหลังบ้าน");
  };
  return <div className="page-stack">
    <section className="feature-intro"><div className="feature-intro-icon"><Sparkles size={23}/></div><div><h2>{label}</h2><p>{desc[page]}</p></div></section>
    {adminOnly&&!isAdmin?<section className="section-card"><Empty title="เมนูสำหรับแอดมิน" sub="บัญชีของคุณไม่มีสิทธิ์ดูแลฟังก์ชันนี้" icon={ShieldCheck}/></section>:<>
      <div className="feature-actions"><button className="outline-button" onClick={onRefresh}><RefreshCw size={15}/> รีเฟรช</button>{(["coupons","flash-sales","tickets","reviews","refunds","reseller","notifications-admin"].includes(page)&&(page!=="coupons"||isAdmin))&&<button className="primary-button" onClick={newAction}><Plus size={15}/>{page==="coupons"?"สร้างคูปอง":page==="flash-sales"?"สร้างแคมเปญ":page==="tickets"?"เปิด Ticket":page==="reviews"?"เขียนรีวิว":page==="refunds"?"ยื่นคำขอเคลม":page==="notifications-admin"?"ส่งประกาศ":"สมัครตัวแทน"}</button>}</div>
      {page==="vip"&&<section className="vip-grid">{["Bronze","Silver","Gold","Platinum"].map((name,i)=><div className={"vip-card vip-"+name.toLowerCase()} key={name}><Trophy size={22}/><strong>{name}</strong><small>ยอดซื้อสะสม {["0","3,000","10,000","30,000"][i]} บาท</small><span>คะแนน x{[1,1.2,1.5,2][i]}</span></div>)}</section>}
      {page==="affiliate"&&<section className="section-card"><div className="section-heading"><div><h2>ลิงก์แนะนำของคุณ</h2><p>แชร์ลิงก์นี้เพื่อรับค่าคอมมิชชันเมื่อออเดอร์ผ่านเงื่อนไข</p></div></div>{showRows&&<><div className="affiliate-code">{String((data[0] as any).referral_code||"กำลังสร้างลิงก์...")}</div><div className="stats-grid"><StatCard label="ผู้เข้าชมลิงก์" value={String((data[0] as any).visits||0)} icon={Users}/><StatCard label="ค่าคอมมิชชันสะสม" value={money((data[0] as any).commission_total||0)} icon={TrendingUp} tone="mint"/><StatCard label="รออนุมัติ" value={money((data[0] as any).commission_pending||0)} icon={Wallet} tone="cream"/></div><button className="primary-button affiliate-copy" onClick={()=>{const link=window.location.origin+"/?ref="+encodeURIComponent(String((data[0] as any).referral_code||""));navigator.clipboard.writeText(link).then(()=>onToast("คัดลอกลิงก์แนะนำแล้ว")).catch(()=>onToast("ไม่สามารถคัดลอกลิงก์ได้"));}}><Copy size={15}/> คัดลอกลิงก์แนะนำ</button></>}<p className="muted">ค่าคอมมิชชันจะถูกบันทึกเป็นรายการรอตรวจสอบเมื่อคำสั่งซื้อจากลิงก์แนะนำชำระเงินแล้ว และไม่นับคำสั่งซื้อของเจ้าของลิงก์เอง</p></section>}
      {page==="points"&&<section className="section-card"><div className="section-heading"><h2>ประวัติคะแนน</h2></div>{showRows?data.map((r:any,i)=><div className="data-row" key={r.id||i}><div><strong>{r.note||r.type||"รายการคะแนน"}</strong><small>{r.created_at?dateText(r.created_at):""}</small></div><b>{r.points>0?"+":""}{r.points||0} คะแนน</b></div>):<Empty title="ยังไม่มีรายการคะแนน" sub="คะแนนจะสะสมเมื่อคำสั่งซื้อได้รับการยืนยันสำเร็จ" icon={Gift}/>}</section>}
      {showRows&&<section className="section-card"><div className="section-heading"><h2>รายการล่าสุด</h2><span className="muted small-text">{data.length} รายการ</span></div>{data.map((r:any,i)=><div className="data-row" key={r.id||i}><div><strong>{r.title||r.subject||r.product_name||r.ticket_number||r.claim_number||r.affiliate_name||r.order_number||r.code||r.name||r.key||r.category||r.type||r.day||r.summary||r.action||r.status||"รายการ"}</strong><small>{r.body||r.reason||r.email||r.order_number||r.value||r.note||r.summary||r.action||r.created_at||""}{r.stock!==undefined?" · สต็อก "+r.stock:""}{r.available_licenses!==undefined?" · License พร้อมใช้ "+r.available_licenses:""}{r.amount!==undefined?" · "+money(r.amount):""}{r.total_amount!==undefined?" · "+money(r.total_amount):""}{r.sales!==undefined?" · ยอดขาย "+money(r.sales):""}{r.total!==undefined?" · ยอดขาย "+money(r.total):""}{r.balance!==undefined?" · คงเหลือ "+money(r.balance):""}{r.count!==undefined?" · จำนวน "+r.count:""}{r.orders!==undefined?" · "+r.orders+" ออเดอร์":""}</small>{r.download_url&&<a className="mini-action" href={r.download_url} target="_blank" rel="noreferrer">ดาวน์โหลดสินค้า</a>}{r.delivery_json&&<details className="delivery-details"><summary>ดูข้อมูลส่งมอบ</summary><code>{r.delivery_json}</code></details>}</div><div className="row-actions"><span className={"status-pill "+statusTone(r.status||"pending")}>{r.status||"บันทึกแล้ว"}</span>{page==="reseller-admin"&&r.status==="pending"&&<><button className="mini-action" onClick={()=>api("/api/admin/resellers/"+r.id,{method:"PATCH",body:JSON.stringify({status:"approved"})}).then(onRefresh).then(()=>onToast("อนุมัติตัวแทนแล้ว")).catch(e=>onToast(e.message))}>อนุมัติ</button><button className="mini-action danger" onClick={()=>api("/api/admin/resellers/"+r.id,{method:"PATCH",body:JSON.stringify({status:"rejected"})}).then(onRefresh).then(()=>onToast("ปฏิเสธคำขอแล้ว")).catch(e=>onToast(e.message))}>ปฏิเสธ</button></>}{page==="refunds"&&isAdmin&&r.status==="pending"&&<><button className="mini-action" onClick={()=>api("/api/admin/refunds/"+r.id,{method:"PATCH",body:JSON.stringify({status:"approved"})}).then(onRefresh).then(()=>onToast("อนุมัติคำขอเคลมแล้ว")).catch(e=>onToast(e.message))}>อนุมัติ</button><button className="mini-action danger" onClick={()=>api("/api/admin/refunds/"+r.id,{method:"PATCH",body:JSON.stringify({status:"rejected"})}).then(onRefresh).then(()=>onToast("ปฏิเสธคำขอแล้ว")).catch(e=>onToast(e.message))}>ปฏิเสธ</button></>}{page==="reviews"&&isAdmin&&r.status==="pending"&&<button className="mini-action" onClick={()=>api("/api/admin/reviews/"+r.id,{method:"PATCH",body:JSON.stringify({status:"published"})}).then(onRefresh).then(()=>onToast("เผยแพร่รีวิวแล้ว")).catch(e=>onToast(e.message))}>เผยแพร่</button>}{page==="affiliate-admin"&&isAdmin&&r.status==="pending"&&<button className="mini-action" onClick={()=>api("/api/admin/affiliate-commissions/"+r.id,{method:"PATCH",body:JSON.stringify({status:"approved"})}).then(onRefresh).then(()=>onToast("อนุมัติค่าคอมมิชชันแล้ว")).catch(e=>onToast(e.message))}>อนุมัติ</button>}{page==="affiliate-admin"&&isAdmin&&r.status==="approved"&&<button className="mini-action" onClick={()=>api("/api/admin/affiliate-commissions/"+r.id,{method:"PATCH",body:JSON.stringify({status:"paid"})}).then(onRefresh).then(()=>onToast("บันทึกว่าจ่ายค่าคอมมิชชันแล้ว")).catch(e=>onToast(e.message))}>จ่ายแล้ว</button>}{page==="finance"&&r.status==="pending"&&<button className="mini-action" onClick={()=>api("/api/admin/wallet-transactions/"+r.id,{method:"PATCH",body:JSON.stringify({status:"approved"})}).then(onRefresh).then(()=>onToast("อนุมัติธุรกรรมแล้ว")).catch(e=>onToast(e.message))}>อนุมัติ</button>}{page==="tickets"&&<button className="mini-action" onClick={()=>onTicketThread(r)}>เปิด Ticket</button>}</div></div>)}</section>}
      {!showRows&&page!=="vip"&&page!=="affiliate"&&<section className="section-card"><Empty title="ยังไม่มีข้อมูลในส่วนนี้" sub={desc[page]||"รายการจะปรากฏเมื่อมีการใช้งาน"} icon={page==="tickets"?LifeBuoy:page==="refunds"?RefreshCw:page==="anomalies"?CircleAlert:FileText}/></section>}
    </>}
  </div>;
}