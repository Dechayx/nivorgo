/**
 * Nivorgo – Supabase Edge Function
 * Deno runtime  |  Express-style routing via "npm:express@4"
 *
 * Replaces the entire Render/Node backend.
 * Deploy:  npx supabase functions deploy api --no-verify-jwt
 */

import express from "npm:express@4";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as bcrypt from "npm:bcryptjs@2";
import { create as jwtCreate, verify as jwtVerify } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

// ── Env vars (injected by Supabase + supabase secrets set …) ──
const SUPABASE_URL       = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SVC_KEY   = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET_STR     = Deno.env.get("JWT_SECRET") ?? "nivorgo_super_secret_key_2026";
const RESEND_API_KEY     = Deno.env.get("RESEND_API_KEY")!;
const FROM_EMAIL         = Deno.env.get("FROM_EMAIL") ?? "Nivorgo Ayurveda <no-reply@nivorgo.com>";
const RAZORPAY_KEY_ID    = Deno.env.get("RAZORPAY_KEY_ID")!;
const RAZORPAY_KEY_SECRET= Deno.env.get("RAZORPAY_KEY_SECRET")!;

// ── Supabase admin client (service-role, bypasses RLS) ──
const supabase = createClient(SUPABASE_URL, SUPABASE_SVC_KEY);

// ── JWT helpers (Deno-compatible, same 24h tokens as before) ──
const jwtKey = await crypto.subtle.importKey(
  "raw",
  new TextEncoder().encode(JWT_SECRET_STR),
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign", "verify"]
);

async function signJwt(payload: Record<string, unknown>) {
  return await jwtCreate({ alg: "HS256", typ: "JWT" }, { ...payload, exp: Math.floor(Date.now() / 1000) + 86400 }, jwtKey);
}

async function verifyJwt(token: string) {
  return await jwtVerify(token, jwtKey);
}

// ── Resend email helper ──
async function sendEmail(opts: { to: string; subject: string; html: string; reply_to?: string }) {
  const tryFrom = async (from: string) => {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, ...opts }),
    });
    return r.json();
  };
  let res = await tryFrom(FROM_EMAIL);
  if (res.error) res = await tryFrom("Nivorgo Ayurveda <onboarding@resend.dev>");
  if (res.error) throw new Error(res.error.message ?? JSON.stringify(res.error));
  return res;
}

// ── Razorpay helper ──
async function razorpayRequest(path: string, body: Record<string, unknown>) {
  const creds = btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`);
  const r = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${creds}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

// ── HMAC-SHA256 for Razorpay signature verification ──
async function hmacSha256(key: string, data: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

// ── Express App ──────────────────────────────────────────────
const app = express();
app.use(express.json());

// CORS — allow nivorgo.com, vercel, localhost
app.use((req, res, next) => {
  const origin = req.headers.origin as string | undefined;
  if (!origin || origin.includes("localhost") || origin.includes("127.0.0.1") ||
      origin.includes("vercel.app") || origin.includes("nivorgo.com")) {
    res.setHeader("Access-Control-Allow-Origin", origin ?? "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,PATCH,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// ── Auth Middleware ──────────────────────────────────────────
async function auth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const header = req.headers["authorization"] as string | undefined;
  const token = header?.split(" ")[1];
  if (!token) return res.status(401).json({ message: "Access Denied. No Token." });
  try {
    const payload = await verifyJwt(token);
    (req as unknown as { user: unknown }).user = payload;
    next();
  } catch {
    res.status(403).json({ message: "Invalid Token." });
  }
}

// ── 0. Ping ──────────────────────────────────────────────────
app.get("/ping", (_req, res) => res.send("Nivorgo Edge is LIVE! 🍃"));

// ── 1. Register ──────────────────────────────────────────────
app.post("/register", async (req, res) => {
  try {
    let { name, email, password } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ message: "Name, email and password are required." });
    email = email.toLowerCase().trim();

    // Check existing verified user
    const { data: existing } = await supabase.from("users").select("id,is_verified").eq("email", email).single();
    if (existing?.is_verified) return res.status(400).json({ message: "Email already registered." });

    // Delete unverified duplicate
    if (existing && !existing.is_verified) await supabase.from("users").delete().eq("email", email);

    const password_hash = await bcrypt.hash(password, 10);
    const otp = String(Math.floor(100000 + Math.random() * 900000));

    const { error } = await supabase.from("users").insert({ name, email, password_hash, otp, is_verified: false });
    if (error) throw new Error(error.message);

    await sendEmail({
      to: email,
      subject: "Verify your Nivorgo Account",
      html: `<div style="font-family:Arial;padding:20px;background:#f9f9f9;border-radius:10px">
               <h2 style="color:#4A5D45">Welcome to Nivorgo!</h2>
               <p>Your verification code is:</p>
               <h1 style="letter-spacing:5px;color:#B4846C">${otp}</h1>
               <p>This code will expire shortly.</p>
             </div>`,
    });

    res.status(201).json({ message: "OTP sent!" });
  } catch (err: unknown) {
    res.status(500).json({ message: "Registration error: " + (err instanceof Error ? err.message : String(err)) });
  }
});

// ── 2. Verify OTP ────────────────────────────────────────────
app.post("/verify-otp", async (req, res) => {
  try {
    let { email, otp } = req.body;
    if (!email || !otp) return res.status(400).json({ message: "Email and OTP are required." });
    email = email.toLowerCase().trim();

    const { data: user } = await supabase.from("users").select("id,otp").eq("email", email).single();
    if (user?.otp?.trim() === otp.toString().trim()) {
      await supabase.from("users").update({ is_verified: true, otp: null }).eq("email", email);
      return res.status(200).json({ message: "Verified successfully!" });
    }
    res.status(400).json({ message: "Invalid OTP." });
  } catch {
    res.status(500).json({ message: "Verification failed." });
  }
});

// ── 3. Login ─────────────────────────────────────────────────
app.post("/login", async (req, res) => {
  try {
    let { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ message: "Email and password are required." });
    email = email.toLowerCase().trim();

    const { data: user } = await supabase.from("users")
      .select("id,name,email,password_hash,is_verified,street,city,zip_code,state,mobile_number,cart")
      .eq("email", email).single();

    if (!user) return res.status(400).json({ message: "User not found. Please register first." });
    if (!user.is_verified) return res.status(401).json({ message: "User not verified. Please verify your OTP." });

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) return res.status(400).json({ message: "Incorrect password." });

    const token = await signJwt({ id: user.id });
    const address = { street: user.street, city: user.city, zipCode: user.zip_code, state: user.state, mobile_number: user.mobile_number };
    res.json({ token, user: { name: user.name, email: user.email, address, cart: user.cart ?? [] } });
  } catch (err: unknown) {
    res.status(500).json({ message: "Login error: " + (err instanceof Error ? err.message : String(err)) });
  }
});

// ── 4. User Orders ───────────────────────────────────────────
app.get("/api/user/orders/:email", auth, async (req, res) => {
  try {
    const email = req.params.email.toLowerCase();
    const { data: user } = await supabase.from("users").select("id").eq("email", email).single();
    if (!user) return res.status(404).json({ message: "User not found" });

    const reqUser = (req as unknown as { user: { id: string } }).user;
    if (reqUser.id !== user.id) return res.status(403).json({ message: "Access Forbidden." });

    const { data: orders } = await supabase.from("orders").select("*")
      .eq("user_id", user.id).order("created_at", { ascending: false });
    res.json(orders ?? []);
  } catch {
    res.status(500).json({ message: "Error fetching orders" });
  }
});

// ── 5. Products (static) ──────────────────────────────────────
app.get("/products", (_req, res) => {
  res.json([
    { name: "Keshypushti Hair Oil",      price: 1609, desc: "Deep nourishment & strengthening.",    benefits: ["Volume", "Vitality"] },
    { name: "Prati Darunaka Hair Oil",   price: 1699, desc: "Combats dandruff effectively.",         benefits: ["Anti-Dandruff", "Scalp Care"] },
    { name: "Prati Palitya Hair Oil",    price: 1699, desc: "Prevents premature greying.",           benefits: ["Restores Pigment", "Shine"] },
    { name: "Shirodhara Hair Oil",       price: 1609, desc: "Stress relief & relaxation.",           benefits: ["Better Sleep", "Calming"] },
    { name: "Keshyadharni Hair Oil",     price: 1609, desc: "Promotes healthy hair growth.",         benefits: ["Strength", "Reduced Breakage"] },
  ]);
});

// ── 6. Place Order (COD) ──────────────────────────────────────
app.post("/place-order", auth, async (req, res) => {
  try {
    const { email, items, total, address } = req.body;
    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).single();
    if (!user) return res.status(404).json({ message: "User not found" });
    const reqUser = (req as unknown as { user: { id: string } }).user;
    if (reqUser.id !== user.id) return res.status(403).json({ message: "Forbidden" });

    await supabase.from("orders").insert({
      user_id: user.id, items, total_amount: total,
      shipping_address: address, status: "Pending"
    });
    await supabase.from("users").update({
      cart: [], street: address.street, city: address.city,
      zip_code: address.zipCode, state: address.state, mobile_number: address.mobile_number
    }).eq("id", user.id);

    res.status(201).json({ message: "Order placed successfully" });
  } catch {
    res.status(500).json({ message: "Order failed" });
  }
});

// ── 7. Create Razorpay Order ──────────────────────────────────
app.post("/create-razorpay-order", auth, async (req, res) => {
  try {
    const { total } = req.body;
    if (!total || isNaN(total) || Number(total) <= 0)
      return res.status(400).json({ message: "Invalid order total amount." });

    const order = await razorpayRequest("/orders", {
      amount: Math.round(Number(total) * 100),
      currency: "INR",
      receipt: `receipt_order_${Date.now()}`,
    });
    res.json(order);
  } catch (err: unknown) {
    res.status(500).json({ message: "Failed to create Razorpay order", error: (err instanceof Error ? err.message : String(err)) });
  }
});

// ── 8. Verify Payment ─────────────────────────────────────────
app.post("/verify-payment", auth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature,
            email, items, total, address } = req.body;

    const expectedSign = await hmacSha256(RAZORPAY_KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (razorpay_signature !== expectedSign)
      return res.status(400).json({ message: "Invalid signature sent!" });

    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).single();
    if (!user) return res.status(404).json({ message: "User not found" });

    const { data: order } = await supabase.from("orders").insert({
      user_id: user.id, items, total_amount: total,
      shipping_address: address, status: "Paid"
    }).select().single();

    await supabase.from("users").update({
      cart: [], street: address.street, city: address.city,
      zip_code: address.zipCode, state: address.state, mobile_number: address.mobile_number
    }).eq("id", user.id);

    res.status(200).json({ message: "Payment verified and order placed successfully", orderId: order?.id });
  } catch (err: unknown) {
    res.status(500).json({ message: "Internal Server Error during verification!" });
  }
});

// ── 9. Update User Profile ────────────────────────────────────
app.put("/api/user/update", auth, async (req, res) => {
  try {
    const { email, address } = req.body;
    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).single();
    if (!user) return res.status(404).json({ message: "User not found" });
    const reqUser = (req as unknown as { user: { id: string } }).user;
    if (reqUser.id !== user.id) return res.status(403).json({ message: "Forbidden" });

    await supabase.from("users").update({
      street: address.street, city: address.city,
      zip_code: address.zipCode, state: address.state, mobile_number: address.mobile_number
    }).eq("id", user.id);

    res.json({ message: "Profile updated", address });
  } catch {
    res.status(500).json({ message: "Update failed" });
  }
});

// ── 10. Contact ───────────────────────────────────────────────
app.post("/contact", async (req, res) => {
  const { name, email, message } = req.body;
  if (!name || !email || !message)
    return res.status(400).json({ message: "Name, email, and message are required." });
  try {
    await sendEmail({
      to: "nivorgo@gmail.com", reply_to: email,
      subject: `🌿 Inquiry from ${name}`,
      html: `<h3>New Message</h3><p><b>From:</b> ${name} (${email})</p><p><b>Message:</b> ${message}</p>`,
    });
    res.json({ message: "Sent!" });
  } catch (err: unknown) {
    res.status(500).json({ message: "Failed to send message: " + (err instanceof Error ? err.message : String(err)) });
  }
});

// ── 11. Admin – Get Orders ────────────────────────────────────
app.get("/api/admin/orders", async (req, res) => {
  try {
    const type = req.query.type as string | undefined;
    let query = supabase.from("orders")
      .select("*, users(name, email)")
      .order("created_at", { ascending: false });

    if (type === "active")  query = query.in("status", ["Pending", "Paid"]);
    if (type === "history") query = query.eq("status", "Completed");

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    res.json(data ?? []);
  } catch {
    res.status(500).json({ message: "Error fetching admin orders" });
  }
});

// ── 12. Admin – Update Order Status ──────────────────────────
app.patch("/api/admin/orders/:id", async (req, res) => {
  try {
    const { status } = req.body;
    await supabase.from("orders").update({ status }).eq("id", req.params.id);
    res.json({ message: "Order updated" });
  } catch {
    res.status(500).json({ message: "Update failed" });
  }
});

// ── 13. Admin – Clear All (move to history) ───────────────────
app.post("/api/admin/orders/clear-all", async (req, res) => {
  try {
    await supabase.from("orders").update({ status: "Completed" }).in("status", ["Pending", "Paid"]);
    res.json({ message: "All active orders moved to history" });
  } catch {
    res.status(500).json({ message: "Clear all failed" });
  }
});

// ── 14. Return Policy (HTML page) ────────────────────────────
app.get("/return-policy", (_req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.send(`<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Return Policy – Nivorgo Ayurveda</title>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600&family=Jost:wght@300;400;500&display=swap" rel="stylesheet"/>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Jost',sans-serif;background:#F9F7F2;color:#3D3D3D;min-height:100vh;display:flex;flex-direction:column}
    .nav-bar{background:#4A5D45;padding:16px 40px;display:flex;align-items:center}
    .brand-name{font-family:'Cormorant Garamond',serif;font-size:1.5rem;font-weight:600;color:#F9F7F2;letter-spacing:3px;text-decoration:none}
    .hero{background:linear-gradient(135deg,#4A5D45,#6B7F65);padding:60px 40px 50px;text-align:center}
    .hero .tag{display:inline-block;font-size:.72rem;letter-spacing:3px;text-transform:uppercase;color:#C8B8A2;border:1px solid rgba(200,184,162,.4);padding:5px 16px;border-radius:20px;margin-bottom:18px}
    .hero h1{font-family:'Cormorant Garamond',serif;font-size:clamp(2rem,5vw,3.2rem);font-weight:500;color:#F9F7F2;margin-bottom:10px}
    .hero p{color:rgba(249,247,242,.75);font-size:.95rem;max-width:500px;margin:0 auto;line-height:1.7}
    .content{flex:1;max-width:820px;margin:60px auto;padding:0 24px;width:100%}
    .card{background:#fff;border-left:4px solid #4A5D45;padding:32px 36px;margin-bottom:24px;box-shadow:0 2px 20px rgba(74,93,69,.07);display:flex;gap:20px;align-items:flex-start;transition:transform .2s,box-shadow .2s}
    .card:hover{transform:translateY(-2px);box-shadow:0 6px 30px rgba(74,93,69,.12)}
    .icon{font-size:1.8rem;flex-shrink:0;margin-top:2px}
    .num{font-size:.65rem;font-weight:500;letter-spacing:2.5px;text-transform:uppercase;color:#B4846C;margin-bottom:6px}
    .title{font-family:'Cormorant Garamond',serif;font-size:1.35rem;font-weight:600;color:#4A5D45;margin-bottom:10px}
    .text{font-size:.95rem;color:#5A5A5A;line-height:1.8}
    .note{background:rgba(74,93,69,.06);border:1px solid rgba(74,93,69,.18);padding:22px 28px;margin-top:10px;font-size:.88rem;color:#4A5D45;line-height:1.7}
    footer{background:#2E3A2A;padding:24px 40px;text-align:center;color:rgba(249,247,242,.5);font-size:.8rem}
    footer a{color:rgba(249,247,242,.65);text-decoration:none;margin:0 8px}
  </style>
</head><body>
  <div class="nav-bar"><a class="brand-name" href="https://nivorgo.com">NIVORGO</a></div>
  <div class="hero"><div class="tag">Customer Care</div><h1>Return Policy</h1><p>We stand behind the quality of every bottle.</p></div>
  <div class="content">
    <div class="card"><div class="icon">📦</div><div><div class="num">Policy 01</div><div class="title">Seven-Day Return Window</div><p class="text">Unopened products can be returned within <strong>seven days of delivery</strong> for a full refund.</p></div></div>
    <div class="card"><div class="icon">🌿</div><div><div class="num">Policy 02</div><div class="title">Original Packaging &amp; Hygiene Standards</div><p class="text">Items must be in their <strong>original packaging with seals intact</strong>. We cannot accept used or opened products.</p></div></div>
    <div class="card"><div class="icon">🔔</div><div><div class="num">Policy 03</div><div class="title">Damaged or Defective Orders</div><p class="text">Notify us <strong>within twenty-four hours</strong> with supporting details if your order arrives damaged.</p></div></div>
    <div class="note"><strong>Need help?</strong> Email <a href="mailto:nivorgo@gmail.com" style="color:#4A5D45;font-weight:600">nivorgo@gmail.com</a> or call <strong>+91 98332 89760</strong>.</div>
  </div>
  <footer><p>© 2026 NIVORGO. All Rights Reserved. &nbsp;|&nbsp;<a href="https://nivorgo.com">Home</a><a href="https://nivorgo.com/#contact">Contact Us</a></p></footer>
</body></html>`);
});

// ── 15. Sitemap ───────────────────────────────────────────────
app.get("/sitemap.xml", (_req, res) => {
  const domain = "https://nivorgo.com";
  const today = new Date().toISOString().split("T")[0];
  const staticPaths = ["/", "/about", "/why-ayurveda", "/products"];
  const productIds = ["keshyadharni", "shirodhara", "pratidarunaka", "pratipalitya", "keshyapushti"];
  const blogIds = ["hair-growth-secrets","science-of-shirodhara","dosha-imbalances-dandruff","melanin-pitta-greying","sourcing-fresh-herbs","biotin-keratin-night-repair"];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  staticPaths.forEach(p => xml += `  <url><loc>${domain}${p}</loc><lastmod>${today}</lastmod><changefreq>${p==="/"?"daily":"weekly"}</changefreq><priority>${p==="/"?"1.0":"0.6"}</priority></url>\n`);
  productIds.forEach(id => xml += `  <url><loc>${domain}/moreinfo/${id}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>\n`);
  blogIds.forEach(id => xml += `  <url><loc>${domain}/blog/${id}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>\n`);
  xml += `</urlset>\n`;
  res.setHeader("Content-Type", "application/xml");
  res.send(xml);
});

// ── Deno serve entrypoint ─────────────────────────────────────
Deno.serve((req: Request) => {
  // Convert Request → IncomingMessage (express adapter for Deno)
  return new Promise((resolve) => {
    // @ts-ignore – express handles the Deno Request via their adapter
    app(req, resolve);
  });
});
