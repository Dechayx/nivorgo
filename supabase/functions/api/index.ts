/**
 * Nivorgo – Supabase Edge Function
 * Deno runtime  |  Hono router ("npm:hono@4")
 *
 * Deploy: npx supabase functions deploy api --no-verify-jwt
 */

import { Hono } from "npm:hono@4";
import { cors } from "npm:hono@4/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as bcrypt from "npm:bcryptjs@2";
import { create as jwtCreate, verify as jwtVerify } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

// ── Env vars ─────────────────────────────────────────────────
const SUPABASE_URL        = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SVC_KEY    = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET_STR      = Deno.env.get("JWT_SECRET") ?? "nivorgo_super_secret_key_2026";
const RESEND_API_KEY      = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM_EMAIL          = Deno.env.get("FROM_EMAIL") ?? "Nivorgo Ayurveda <no-reply@nivorgo.com>";
const RAZORPAY_KEY_ID     = Deno.env.get("RAZORPAY_KEY_ID") ?? "";
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SVC_KEY);

// ── JWT helpers ──────────────────────────────────────────────
const jwtKey = await crypto.subtle.importKey(
  "raw",
  new TextEncoder().encode(JWT_SECRET_STR),
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign", "verify"],
);

async function signJwt(payload: Record<string, unknown>) {
  return await jwtCreate(
    { alg: "HS256", typ: "JWT" },
    { ...payload, exp: Math.floor(Date.now() / 1000) + 86400 },
    jwtKey,
  );
}

async function verifyJwt(token: string) {
  return await jwtVerify(token, jwtKey);
}

// ── Resend email helper ──────────────────────────────────────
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

// ── Razorpay helper ──────────────────────────────────────────
async function razorpayRequest(path: string, body: Record<string, unknown>) {
  const creds = btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`);
  const r = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${creds}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

// ── HMAC-SHA256 for Razorpay signature verification ──────────
async function hmacSha256(key: string, data: string) {
  const k = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Order mapper (Postgres → Frontend Mongoose-compatible shape) ──
// deno-lint-ignore no-explicit-any
function mapOrder(o: any) {
  return {
    _id: o.id,
    userId: o.users ? { name: o.users.name, email: o.users.email } : o.user_id,
    items: o.items ?? [],
    totalAmount: o.total_amount,
    shippingAddress: o.shipping_address ?? {},
    status: o.status,
    createdAt: o.created_at,
  };
}

// ── Hono App (basePath "/api" matches Supabase /functions/v1/api/*) ──
const app = new Hono().basePath("/api");

app.use(
  "*",
  cors({
    origin: (origin) => {
      if (
        !origin ||
        origin.includes("localhost") ||
        origin.includes("127.0.0.1") ||
        origin.includes("vercel.app") ||
        origin.includes("nivorgo.com")
      ) {
        return origin || "*";
      }
      return null;
    },
    allowMethods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

// ── Auth helper ──────────────────────────────────────────────
async function authenticate(authHeader: string | undefined): Promise<{ id: string } | null> {
  const token = authHeader?.split(" ")[1];
  if (!token) return null;
  try {
    const payload = await verifyJwt(token);
    return payload as unknown as { id: string };
  } catch {
    return null;
  }
}

// ── 0. Ping ──────────────────────────────────────────────────
app.get("/ping", (c) => c.text("Nivorgo Edge is LIVE! 🍃"));

// ── 1. Register ──────────────────────────────────────────────
app.post("/register", async (c) => {
  try {
    const body = await c.req.json();
    let { name, email, password } = body;
    if (!name || !email || !password) {
      return c.json({ message: "Name, email and password are required." }, 400);
    }
    email = String(email).toLowerCase().trim();

    const { data: existing } = await supabase
      .from("users")
      .select("id,is_verified")
      .eq("email", email)
      .maybeSingle();

    if (existing?.is_verified) {
      return c.json({ message: "Email already registered." }, 400);
    }
    if (existing && !existing.is_verified) {
      await supabase.from("users").delete().eq("email", email);
    }

    const password_hash = await bcrypt.hash(password, 10);
    const otp = String(Math.floor(100000 + Math.random() * 900000));

    const { error } = await supabase
      .from("users")
      .insert({ name, email, password_hash, otp, is_verified: false });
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

    return c.json({ message: "OTP sent!" }, 201);
  } catch (err: unknown) {
    return c.json({ message: "Registration error: " + (err instanceof Error ? err.message : String(err)) }, 500);
  }
});

// ── 2. Verify OTP ────────────────────────────────────────────
app.post("/verify-otp", async (c) => {
  try {
    const body = await c.req.json();
    let { email, otp } = body;
    if (!email || !otp) return c.json({ message: "Email and OTP are required." }, 400);
    email = String(email).toLowerCase().trim();

    const { data: user } = await supabase.from("users").select("id,otp").eq("email", email).maybeSingle();
    if (user?.otp?.trim() === otp.toString().trim()) {
      await supabase.from("users").update({ is_verified: true, otp: null }).eq("email", email);
      return c.json({ message: "Verified successfully!" }, 200);
    }
    return c.json({ message: "Invalid OTP." }, 400);
  } catch {
    return c.json({ message: "Verification failed." }, 500);
  }
});

// ── 3. Login ─────────────────────────────────────────────────
app.post("/login", async (c) => {
  try {
    const body = await c.req.json();
    let { email, password } = body;
    if (!email || !password) return c.json({ message: "Email and password are required." }, 400);
    email = String(email).toLowerCase().trim();

    const { data: user } = await supabase
      .from("users")
      .select("id,name,email,password_hash,is_verified,street,city,zip_code,state,mobile_number,cart")
      .eq("email", email)
      .maybeSingle();

    if (!user) return c.json({ message: "User not found. Please register first." }, 400);
    if (!user.is_verified) return c.json({ message: "User not verified. Please verify your OTP." }, 401);

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) return c.json({ message: "Incorrect password." }, 400);

    const token = await signJwt({ id: user.id });
    const address = {
      street: user.street,
      city: user.city,
      zipCode: user.zip_code,
      state: user.state,
      mobile_number: user.mobile_number,
    };
    return c.json({ token, user: { name: user.name, email: user.email, address, cart: user.cart ?? [] } });
  } catch (err: unknown) {
    return c.json({ message: "Login error: " + (err instanceof Error ? err.message : String(err)) }, 500);
  }
});

// ── 4. User Orders ───────────────────────────────────────────
app.get("/api/user/orders/:email", async (c) => {
  const reqUser = await authenticate(c.req.header("authorization"));
  if (!reqUser) return c.json({ message: "Access Denied. Invalid or Missing Token." }, 401);

  try {
    const email = c.req.param("email").toLowerCase();
    const { data: user } = await supabase.from("users").select("id").eq("email", email).maybeSingle();
    if (!user) return c.json({ message: "User not found" }, 404);
    if (reqUser.id !== user.id) return c.json({ message: "Access Forbidden." }, 403);

    const { data: orders } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    return c.json((orders ?? []).map(mapOrder));
  } catch {
    return c.json({ message: "Error fetching orders" }, 500);
  }
});

// ── 5. Products (static) ─────────────────────────────────────
app.get("/products", (c) => {
  return c.json([
    { name: "Keshypushti Hair Oil",    price: 1609, desc: "Deep nourishment & strengthening.", benefits: ["Volume", "Vitality"] },
    { name: "Prati Darunaka Hair Oil", price: 1699, desc: "Combats dandruff effectively.",      benefits: ["Anti-Dandruff", "Scalp Care"] },
    { name: "Prati Palitya Hair Oil",  price: 1699, desc: "Prevents premature greying.",        benefits: ["Restores Pigment", "Shine"] },
    { name: "Shirodhara Hair Oil",     price: 1609, desc: "Stress relief & relaxation.",        benefits: ["Better Sleep", "Calming"] },
    { name: "Keshyadharni Hair Oil",   price: 1609, desc: "Promotes healthy hair growth.",      benefits: ["Strength", "Reduced Breakage"] },
  ]);
});

// ── 6. Place Order (COD) ─────────────────────────────────────
app.post("/place-order", async (c) => {
  const reqUser = await authenticate(c.req.header("authorization"));
  if (!reqUser) return c.json({ message: "Access Denied. Invalid or Missing Token." }, 401);

  try {
    const { email, items, total, address } = await c.req.json();
    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).maybeSingle();
    if (!user) return c.json({ message: "User not found" }, 404);
    if (reqUser.id !== user.id) return c.json({ message: "Forbidden" }, 403);

    await supabase.from("orders").insert({
      user_id: user.id,
      items,
      total_amount: total,
      shipping_address: address,
      status: "Pending",
    });
    await supabase
      .from("users")
      .update({
        cart: [],
        street: address.street,
        city: address.city,
        zip_code: address.zipCode,
        state: address.state,
        mobile_number: address.mobile_number,
      })
      .eq("id", user.id);

    return c.json({ message: "Order placed successfully" }, 201);
  } catch {
    return c.json({ message: "Order failed" }, 500);
  }
});

// ── 7. Create Razorpay Order ─────────────────────────────────
app.post("/create-razorpay-order", async (c) => {
  const reqUser = await authenticate(c.req.header("authorization"));
  if (!reqUser) return c.json({ message: "Access Denied. Invalid or Missing Token." }, 401);

  try {
    const { total } = await c.req.json();
    if (!total || isNaN(total) || Number(total) <= 0) {
      return c.json({ message: "Invalid order total amount." }, 400);
    }
    const order = await razorpayRequest("/orders", {
      amount: Math.round(Number(total) * 100),
      currency: "INR",
      receipt: `receipt_order_${Date.now()}`,
    });
    return c.json(order);
  } catch (err: unknown) {
    return c.json(
      { message: "Failed to create Razorpay order", error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

// ── 8. Verify Payment ────────────────────────────────────────
app.post("/verify-payment", async (c) => {
  const reqUser = await authenticate(c.req.header("authorization"));
  if (!reqUser) return c.json({ message: "Access Denied. Invalid or Missing Token." }, 401);

  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, email, items, total, address } =
      await c.req.json();

    const expectedSign = await hmacSha256(RAZORPAY_KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (razorpay_signature !== expectedSign) {
      return c.json({ message: "Invalid signature sent!" }, 400);
    }

    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).maybeSingle();
    if (!user) return c.json({ message: "User not found" }, 404);

    const { data: order } = await supabase
      .from("orders")
      .insert({
        user_id: user.id,
        items,
        total_amount: total,
        shipping_address: address,
        status: "Paid",
      })
      .select()
      .single();

    await supabase
      .from("users")
      .update({
        cart: [],
        street: address.street,
        city: address.city,
        zip_code: address.zipCode,
        state: address.state,
        mobile_number: address.mobile_number,
      })
      .eq("id", user.id);

    return c.json({ message: "Payment verified and order placed successfully", orderId: order?.id }, 200);
  } catch {
    return c.json({ message: "Internal Server Error during verification!" }, 500);
  }
});

// ── 9. Update User Profile ───────────────────────────────────
app.put("/api/user/update", async (c) => {
  const reqUser = await authenticate(c.req.header("authorization"));
  if (!reqUser) return c.json({ message: "Access Denied. Invalid or Missing Token." }, 401);

  try {
    const { email, address } = await c.req.json();
    const { data: user } = await supabase.from("users").select("id").eq("email", email.toLowerCase()).maybeSingle();
    if (!user) return c.json({ message: "User not found" }, 404);
    if (reqUser.id !== user.id) return c.json({ message: "Forbidden" }, 403);

    await supabase
      .from("users")
      .update({
        street: address.street,
        city: address.city,
        zip_code: address.zipCode,
        state: address.state,
        mobile_number: address.mobile_number,
      })
      .eq("id", user.id);

    return c.json({ message: "Profile updated", address });
  } catch {
    return c.json({ message: "Update failed" }, 500);
  }
});

// ── 10. Contact ──────────────────────────────────────────────
app.post("/contact", async (c) => {
  const { name, email, message } = await c.req.json();
  if (!name || !email || !message) {
    return c.json({ message: "Name, email, and message are required." }, 400);
  }
  try {
    await sendEmail({
      to: "nivorgo@gmail.com",
      reply_to: email,
      subject: `🌿 Inquiry from ${name}`,
      html: `<h3>New Message</h3><p><b>From:</b> ${name} (${email})</p><p><b>Message:</b> ${message}</p>`,
    });
    return c.json({ message: "Sent!" });
  } catch (err: unknown) {
    return c.json({ message: "Failed to send message: " + (err instanceof Error ? err.message : String(err)) }, 500);
  }
});

// ── 11. Admin – Get Orders ───────────────────────────────────
app.get("/api/admin/orders", async (c) => {
  try {
    const type = c.req.query("type");
    let query = supabase.from("orders").select("*, users(name, email)").order("created_at", { ascending: false });

    if (type === "active") query = query.in("status", ["Pending", "Paid"]);
    if (type === "history") query = query.eq("status", "Completed");

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return c.json((data ?? []).map(mapOrder));
  } catch {
    return c.json({ message: "Error fetching admin orders" }, 500);
  }
});

// ── 12. Admin – Update Order Status ──────────────────────────
app.patch("/api/admin/orders/:id", async (c) => {
  try {
    const { status } = await c.req.json();
    await supabase.from("orders").update({ status }).eq("id", c.req.param("id"));
    return c.json({ message: "Order updated" });
  } catch {
    return c.json({ message: "Update failed" }, 500);
  }
});

// ── 13. Admin – Clear All (move to history) ──────────────────
app.post("/api/admin/orders/clear-all", async (c) => {
  try {
    await supabase.from("orders").update({ status: "Completed" }).in("status", ["Pending", "Paid"]);
    return c.json({ message: "All active orders moved to history" });
  } catch {
    return c.json({ message: "Clear all failed" }, 500);
  }
});

// ── 14. Return Policy (HTML page) ────────────────────────────
app.get("/return-policy", (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Return Policy – Nivorgo Ayurveda</title>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400&family=Jost:wght@300;400;500&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Jost', sans-serif;
      background-color: #F9F7F2;
      color: #3D3D3D;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }
    .nav-bar {
      background-color: #4A5D45;
      padding: 16px 40px;
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .nav-bar a { text-decoration: none; display: flex; align-items: center; gap: 12px; }
    .nav-bar .brand-name {
      font-family: 'Cormorant Garamond', serif;
      font-size: 1.5rem;
      font-weight: 600;
      color: #F9F7F2;
      letter-spacing: 3px;
    }
    .hero-strip {
      background: linear-gradient(135deg, #4A5D45 0%, #6B7F65 100%);
      padding: 60px 40px 50px;
      text-align: center;
    }
    .hero-strip .tag {
      display: inline-block;
      font-size: 0.72rem;
      font-weight: 500;
      letter-spacing: 3px;
      text-transform: uppercase;
      color: #C8B8A2;
      border: 1px solid rgba(200,184,162,0.4);
      padding: 5px 16px;
      border-radius: 20px;
      margin-bottom: 18px;
    }
    .hero-strip h1 {
      font-family: 'Cormorant Garamond', serif;
      font-size: clamp(2rem, 5vw, 3.2rem);
      font-weight: 500;
      color: #F9F7F2;
      margin-bottom: 10px;
    }
    .hero-strip p {
      color: rgba(249,247,242,0.75);
      font-size: 0.95rem;
      max-width: 500px;
      margin: 0 auto;
      line-height: 1.7;
    }
    .content {
      flex: 1;
      max-width: 820px;
      margin: 60px auto;
      padding: 0 24px;
      width: 100%;
    }
    .policy-card {
      background: #fff;
      border-radius: 2px;
      border-left: 4px solid #4A5D45;
      padding: 32px 36px;
      margin-bottom: 24px;
      box-shadow: 0 2px 20px rgba(74,93,69,0.07);
      display: flex;
      gap: 20px;
      align-items: flex-start;
      transition: transform 0.2s ease, box-shadow 0.2s ease;
    }
    .policy-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 30px rgba(74,93,69,0.12);
    }
    .policy-icon { font-size: 1.8rem; flex-shrink: 0; margin-top: 2px; }
    .policy-body { flex: 1; }
    .policy-num {
      font-size: 0.65rem;
      font-weight: 500;
      letter-spacing: 2.5px;
      text-transform: uppercase;
      color: #B4846C;
      margin-bottom: 6px;
    }
    .policy-title {
      font-family: 'Cormorant Garamond', serif;
      font-size: 1.35rem;
      font-weight: 600;
      color: #4A5D45;
      margin-bottom: 10px;
    }
    .policy-text { font-size: 0.95rem; color: #5A5A5A; line-height: 1.8; }
    .note-box {
      background: rgba(74,93,69,0.06);
      border: 1px solid rgba(74,93,69,0.18);
      border-radius: 2px;
      padding: 22px 28px;
      margin-top: 10px;
      font-size: 0.88rem;
      color: #4A5D45;
      line-height: 1.7;
    }
    .note-box strong { font-weight: 600; }
    footer {
      background-color: #2E3A2A;
      padding: 24px 40px;
      text-align: center;
      color: rgba(249,247,242,0.5);
      font-size: 0.8rem;
      letter-spacing: 0.5px;
    }
    footer a { color: rgba(249,247,242,0.65); text-decoration: none; margin: 0 8px; }
    footer a:hover { color: #F9F7F2; }
    @media (max-width: 600px) {
      .nav-bar { padding: 14px 20px; }
      .hero-strip { padding: 40px 20px 36px; }
      .content { margin: 36px auto; }
      .policy-card { flex-direction: column; gap: 12px; padding: 24px 20px; }
    }
  </style>
</head>
<body>
  <div class="nav-bar">
    <a href="https://nivorgo.com"><span class="brand-name">NIVORGO</span></a>
  </div>
  <div class="hero-strip">
    <div class="tag">Customer Care</div>
    <h1>Return Policy</h1>
    <p>We stand behind the quality of every bottle. Here's how we make it right.</p>
  </div>
  <div class="content">
    <div class="policy-card">
      <div class="policy-icon">📦</div>
      <div class="policy-body">
        <div class="policy-num">Policy 01</div>
        <div class="policy-title">Seven-Day Return Window</div>
        <p class="policy-text">Unopened products can be returned within <strong>seven days of delivery</strong> for a full refund. We want you to feel completely confident in every purchase.</p>
      </div>
    </div>
    <div class="policy-card">
      <div class="policy-icon">🌿</div>
      <div class="policy-body">
        <div class="policy-num">Policy 02</div>
        <div class="policy-title">Original Packaging &amp; Hygiene Standards</div>
        <p class="policy-text">To ensure hygiene and safety, items must be in their <strong>original packaging with seals intact</strong>. We unfortunately cannot accept used or opened products.</p>
      </div>
    </div>
    <div class="policy-card">
      <div class="policy-icon">🔔</div>
      <div class="policy-body">
        <div class="policy-num">Policy 03</div>
        <div class="policy-title">Damaged or Defective Orders</div>
        <p class="policy-text">If your order arrives damaged or defective, please <strong>notify us within twenty-four hours</strong> with supporting details so we can resolve the issue promptly.</p>
      </div>
    </div>
    <div class="note-box">
      <strong>Need help?</strong> Reach our customer care team at
      <a href="mailto:nivorgo@gmail.com" style="color:#4A5D45;font-weight:600;">nivorgo@gmail.com</a>
      or call <strong>+91 98332 89760</strong>. We typically respond within one business day.
    </div>
  </div>
  <footer>
    <p>© 2026 NIVORGO. All Rights Reserved. &nbsp;|&nbsp;
      <a href="https://nivorgo.com">Home</a>
      <a href="https://nivorgo.com/#contact">Contact Us</a>
    </p>
  </footer>
</body>
</html>`);
});

// ── 15. Sitemap ──────────────────────────────────────────────
app.get("/sitemap.xml", (c) => {
  const domain = "https://nivorgo.com";
  const today = new Date().toISOString().split("T")[0];
  const staticPaths = ["/", "/about", "/why-ayurveda", "/products"];
  const productIds = ["keshyadharni", "shirodhara", "pratidarunaka", "pratipalitya", "keshyapushti"];
  const blogIds = [
    "hair-growth-secrets",
    "science-of-shirodhara",
    "dosha-imbalances-dandruff",
    "melanin-pitta-greying",
    "sourcing-fresh-herbs",
    "biotin-keratin-night-repair",
  ];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  staticPaths.forEach((p) => {
    xml += `  <url><loc>${domain}${p}</loc><lastmod>${today}</lastmod><changefreq>${p === "/" ? "daily" : "weekly"}</changefreq><priority>${p === "/" ? "1.0" : "0.6"}</priority></url>\n`;
  });
  productIds.forEach((id) => {
    xml += `  <url><loc>${domain}/moreinfo/${id}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>\n`;
  });
  blogIds.forEach((id) => {
    xml += `  <url><loc>${domain}/blog/${id}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>\n`;
  });
  xml += `</urlset>\n`;
  return c.text(xml, 200, { "Content-Type": "application/xml" });
});

Deno.serve(app.fetch);
