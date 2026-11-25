const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Resend } = require('resend');
const crypto = require('crypto');
const Razorpay = require('razorpay');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'nivorgo_super_secret_key_2026';

// Initialize Razorpay
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// --- MIDDLEWARE ---
// Debug Logger for Production
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} - Origin: ${req.headers.origin}`);
    next();
});
// Define allowed origins (e.g., your frontend URL)
const corsOptions = {
    origin: function (origin, callback) {
        // Allow localhost, 127.0.0.1, vercel.app subdomains, and the main domain nivorgo.com
        if (!origin || origin.includes('localhost') || origin.includes('127.0.0.1') || origin.includes('vercel.app') || origin.includes('nivorgo.com')) {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true
};

app.use(cors(corsOptions));
app.use(express.json());

// --- DATABASE CONNECTION ---
// Using the URI from your previous backend
const dbURI = process.env.MONGODB_URI || 'mongodb+srv://Nivorgo_user:kaK7Mn6juueJhjcQ@nivorgo.lergdu3.mongodb.net/?appName=Nivorgo';
mongoose.connect(dbURI)
    .then(() => console.log("🍃 Nivorgo Database Connected"))
    .catch(err => console.error("❌ DB Error:", err));

// --- MODELS ---
const UserSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, unique: true, required: true },
    password: { type: String, required: true },
    isVerified: { type: Boolean, default: false },
    otp: { type: String },
    address: {
        street: { type: String, default: "" },
        city: { type: String, default: "" },
        zipCode: { type: String, default: "" },
        state: { type: String, default: "" },
        mobile_number: {
            type: String,
            default: "",
            validate: {
                validator: function (v) {
                    if (!v || v === "") return true;
                    return /^\d{10}$/.test(v.trim());
                },
                message: props => `${props.value} is not a valid 10-digit phone number!`
            }
        }
    },
    cart: [{ name: String, price: Number, quantity: { type: Number, default: 1 } }]
});
const User = mongoose.model('User', UserSchema);

const Order = mongoose.model('Order', new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    items: { type: Array, required: true },
    totalAmount: { type: Number, required: true },
    shippingAddress: { street: String, city: String, zipCode: String, state: String, mobile_number: String },
    status: { type: String, default: 'Pending' },
    createdAt: { type: Date, default: Date.now }
}));

// --- EMAIL CONFIGURATION (Resend) ---
const resend = new Resend(process.env.RESEND_API_KEY);
const PRIMARY_FROM_EMAIL = process.env.FROM_EMAIL || 'Nivorgo Ayurveda <no-reply@nivorgo.com>';
const FALLBACK_FROM_EMAIL = 'Nivorgo Ayurveda <onboarding@resend.dev>';

const sendEmail = async (emailOptions) => {
    try {
        const { data, error } = await resend.emails.send({ ...emailOptions, from: PRIMARY_FROM_EMAIL });
        if (error) {
            console.warn("⚠️ Primary email failed, retrying with onboarding@resend.dev:", error.message);
            const fallbackRes = await resend.emails.send({ ...emailOptions, from: FALLBACK_FROM_EMAIL });
            if (fallbackRes.error) throw fallbackRes.error;
            return fallbackRes.data;
        }
        return data;
    } catch (err) {
        console.warn("⚠️ Exception during primary email send, retrying with onboarding@resend.dev:", err.message);
        const fallbackRes = await resend.emails.send({ ...emailOptions, from: FALLBACK_FROM_EMAIL });
        if (fallbackRes.error) throw fallbackRes.error;
        return fallbackRes.data;
    }
};

// --- ROUTES ---
// 0. Health Check & Test Email
app.get('/ping', (req, res) => res.send('Nivorgo Backend is LIVE! 🍃'));

app.get('/test-email', async (req, res) => {
    try {
        const data = await sendEmail({
            to: 'nivorgo@gmail.com',
            subject: 'Email Test Success! 🚀',
            html: '<strong>Your backend can now send emails via Resend.</strong>'
        });
        res.json({ message: "Test email sent successfully!", data });
    } catch (err) {
        console.error("❌ Resend Error:", err);
        res.status(500).json({ message: "Resend Failed", details: err.message });
    }
});

// 1. Auth & OTP
app.post('/register', async (req, res) => {
    try {
        let { name, email, password } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({ message: "Name, email and password are required." });
        }
        email = email.toLowerCase().trim();
        const existingVerifiedUser = await User.findOne({ email, isVerified: true });
        if (existingVerifiedUser) return res.status(400).json({ message: "Email already registered." });

        await User.deleteOne({ email, isVerified: false });
        const hashedPassword = await bcrypt.hash(password, 10);
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        const newUser = new User({ name, email, password: hashedPassword, otp, isVerified: false });
        await newUser.save();
        console.log(`✅ User ${email} saved to DB, sending email...`);

        try {
            await sendEmail({
                to: email,
                subject: 'Verify your Nivorgo Account',
                html: `<div style="font-family: Arial; padding: 20px; background-color: #f9f9f9; border-radius: 10px;">
                        <h2 style="color: #4A5D45;">Welcome to Nivorgo!</h2>
                        <p>Your verification code is:</p>
                        <h1 style="letter-spacing: 5px; color: #B4846C;">${otp}</h1>
                        <p>This code will expire shortly.</p>
                      </div>`
            });
            console.log(`📧 OTP sent successfully to ${email}`);
            res.status(201).json({ message: "OTP sent!" });
        } catch (emailErr) {
            console.error("❌ Resend Error:", emailErr);
            res.status(500).json({ message: "Registration created, but failed to deliver OTP email: " + emailErr.message });
        }
    } catch (err) {
        console.error("❌ Registration DB Error:", err);
        res.status(500).json({ message: "Registration error: " + err.message });
    }
});

app.post('/verify-otp', async (req, res) => {
    try {
        let { email, otp } = req.body;
        if (!email || !otp) return res.status(400).json({ message: "Email and OTP are required." });
        email = email.toLowerCase().trim();
        const user = await User.findOne({ email });
        if (user && user.otp && user.otp.trim() === otp.toString().trim()) {
            user.isVerified = true;
            user.otp = undefined;
            await user.save();
            res.status(200).json({ message: "Verified successfully!" });
        } else { res.status(400).json({ message: "Invalid OTP." }); }
    } catch (err) { res.status(500).json({ message: "Verification failed." }); }
});

app.post('/login', async (req, res) => {
    try {
        let { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ message: "Email and password are required." });
        email = email.toLowerCase().trim();
        const user = await User.findOne({ email });
        if (!user) return res.status(400).json({ message: "User not found. Please register first." });
        if (!user.isVerified) return res.status(401).json({ message: "User not verified. Please verify your OTP." });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: "Incorrect password." });

        const token = jwt.sign({ id: user._id }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ token, user: { name: user.name, email: user.email, address: user.address, cart: user.cart } });
    } catch (err) { res.status(500).json({ message: "Login error: " + err.message }); }
});

// --- AUTH MIDDLEWARE ---
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) return res.status(401).json({ message: "Access Denied. No Token." });

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ message: "Invalid Token." });
        req.user = user;
        next();
    });
};

// 2. User Data
app.get('/api/user/orders/:email', authenticateToken, async (req, res) => {
    try {
        // Optional: specific check to ensure user only sees their own orders
        const user = await User.findOne({ email: req.params.email.toLowerCase() });
        if (!user) return res.status(404).json({ message: "User not found" });

        // Security check: ensure token user ID matches route user ID
        if (req.user.id !== user._id.toString()) {
            return res.status(403).json({ message: "Access Forbidden: Not your account." });
        }

        const orders = await Order.find({ userId: user._id }).sort({ createdAt: -1 });
        res.json(orders);
    } catch (err) { res.status(500).json({ message: "Error fetching orders" }); }
});

// 3. Products
app.get('/products', (req, res) => {
    // Serving simplified product data compatible with the React frontend
    const products = [
        { name: 'Keshypushti Hair Oil', price: 1609, desc: 'Deep nourishment & strengthening.', benefits: ['Volume', 'Vitality'] },
        { name: 'Prati Darunaka Hair Oil', price: 1699, desc: 'Combats dandruff effectively.', benefits: ['Anti-Dandruff', 'Scalp Care'] },
        { name: 'Prati Palitya Hair Oil', price: 1699, desc: 'Prevents premature greying.', benefits: ['Restores Pigment', 'Shine'] },
        { name: 'Shirodhara Hair Oil', price: 1609, desc: 'Stress relief & relaxation.', benefits: ['Better Sleep', 'Calming'] },
        { name: 'Keshyadharni Hair Oil', price: 1609, desc: 'Promotes healthy hair growth.', benefits: ['Strength', 'Reduced Breakage'] }
    ];
    res.json(products);
});

// 4. Orders
app.post('/place-order', authenticateToken, async (req, res) => {
    try {
        const { email, items, total, address } = req.body;

        // Security check
        const user = await User.findOne({ email: email.toLowerCase() });
        if (!user) return res.status(404).json({ message: "User not found" });
        if (req.user.id !== user._id.toString()) return res.status(403).json({ message: "Forbidden" });

        const newOrder = new Order({
            userId: user._id,
            items,
            totalAmount: total,
            shippingAddress: address
        });

        await newOrder.save();

        await User.findOneAndUpdate(
            { email: email.toLowerCase() },
            { $set: { cart: [], address: address } }
        );

        res.status(201).json({ message: "Order placed successfully" });
    } catch (err) { res.status(500).json({ message: "Order failed" }); }
});

app.post('/create-razorpay-order', authenticateToken, async (req, res) => {
    try {
        const { total } = req.body;
        if (!total || isNaN(total) || Number(total) <= 0) {
            return res.status(400).json({ message: "Invalid order total amount." });
        }
        console.log("Creating Razorpay order for total:", total);
        const options = {
            amount: Math.round(Number(total) * 100), // amount in paise, ensure integer
            currency: 'INR',
            receipt: `receipt_order_${Date.now()}`
        };

        const order = await razorpay.orders.create(options);
        res.json(order);
    } catch (err) {
        console.error("Razorpay order error details:", err);
        res.status(500).json({ message: "Failed to create Razorpay order", error: err.message });
    }
});

app.post('/verify-payment', authenticateToken, async (req, res) => {
    try {
        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            email,
            items,
            total,
            address
        } = req.body;

        const sign = razorpay_order_id + "|" + razorpay_payment_id;
        const expectedSign = crypto
            .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
            .update(sign.toString())
            .digest("hex");

        if (razorpay_signature === expectedSign) {
            // Payment is valid
            const user = await User.findOne({ email: email.toLowerCase() });
            if (!user) return res.status(404).json({ message: "User not found" });

            const newOrder = new Order({
                userId: user._id,
                items,
                totalAmount: total,
                shippingAddress: address,
                status: 'Paid'
            });

            await newOrder.save();

            await User.findOneAndUpdate(
                { email: email.toLowerCase() },
                { $set: { cart: [], address: address } }
            );

            res.status(200).json({ message: "Payment verified and order placed successfully", orderId: newOrder._id });
        } else {
            res.status(400).json({ message: "Invalid signature sent!" });
        }
    } catch (error) {
        console.error("Payment verification error:", error);
        res.status(500).json({ message: "Internal Server Error during verification!" });
    }
});

// ... (Contact and Admin routes remain same)

// 7. User Update API
app.put('/api/user/update', authenticateToken, async (req, res) => {
    try {
        const { email, address } = req.body;
        // Verify User
        const userCheck = await User.findOne({ email: email.toLowerCase() });
        if (req.user.id !== userCheck._id.toString()) return res.status(403).json({ message: "Forbidden" });

        const user = await User.findOneAndUpdate(
            { email: email.toLowerCase() },
            { $set: { address: address } },
            { new: true }
        );
        res.json({ message: "Profile updated", address: user.address });
    } catch (err) { res.status(500).json({ message: "Update failed" }); }
});

// 5. Contact
app.post('/contact', async (req, res) => {
    const { name, email, message } = req.body;
    if (!name || !email || !message) {
        return res.status(400).json({ message: "Name, email, and message are required." });
    }
    try {
        const data = await sendEmail({
            to: 'nivorgo@gmail.com',
            reply_to: email,
            subject: `🌿 Inquiry from ${name}`,
            html: `<h3>New Message</h3><p><b>From:</b> ${name} (${email})</p><p><b>Message:</b> ${message}</p>`
        });
        res.json({ message: "Sent!", data });
    } catch (err) {
        console.error("❌ Resend Contact Error:", err);
        res.status(500).json({ message: "Failed to send message: " + err.message });
    }
});

// 6. Admin API
app.get('/api/admin/orders', async (req, res) => {
    try {
        const { type } = req.query;
        let filter = {};

        if (type === 'active') {
            filter = { status: { $in: ['Pending', 'Paid'] } };
        } else if (type === 'history') {
            filter = { status: 'Completed' };
        }

        const orders = await Order.find(filter).populate('userId', 'name email').sort({ createdAt: -1 });
        res.json(orders);
    } catch (err) { res.status(500).json({ message: "Error fetching admin orders" }); }
});

app.patch('/api/admin/orders/:id', async (req, res) => {
    try {
        const { status } = req.body;
        await Order.findByIdAndUpdate(req.params.id, { status });
        res.json({ message: "Order updated" });
    } catch (err) { res.status(500).json({ message: "Update failed" }); }
});

app.post('/api/admin/orders/clear-all', async (req, res) => {
    try {
        // Mark all 'Pending' and 'Paid' orders as 'Completed' (Move to History)
        await Order.updateMany({ status: { $in: ['Pending', 'Paid'] } }, { $set: { status: 'Completed' } });
        res.json({ message: "All active orders moved to history" });
    } catch (err) { res.status(500).json({ message: "Clear all failed" }); }
});

// 8. Return Policy Page
app.get('/return-policy', (req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.status(200).send(`<!DOCTYPE html>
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

    /* ---- Navbar ---- */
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

    /* ---- Hero strip ---- */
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

    /* ---- Content ---- */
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

    .policy-icon {
      font-size: 1.8rem;
      flex-shrink: 0;
      margin-top: 2px;
    }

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
    .policy-text {
      font-size: 0.95rem;
      color: #5A5A5A;
      line-height: 1.8;
    }

    /* ---- Note box ---- */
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

    /* ---- Footer ---- */
    footer {
      background-color: #2E3A2A;
      padding: 24px 40px;
      text-align: center;
      color: rgba(249,247,242,0.5);
      font-size: 0.8rem;
      letter-spacing: 0.5px;
    }
    footer a {
      color: rgba(249,247,242,0.65);
      text-decoration: none;
      margin: 0 8px;
    }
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

  <!-- Navbar -->
  <div class="nav-bar">
    <a href="https://nivorgo.com">
      <span class="brand-name">NIVORGO</span>
    </a>
  </div>

  <!-- Hero -->
  <div class="hero-strip">
    <div class="tag">Customer Care</div>
    <h1>Return Policy</h1>
    <p>We stand behind the quality of every bottle. Here's how we make it right.</p>
  </div>

  <!-- Policies -->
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

  <!-- Footer -->
  <footer>
    <p>© 2026 NIVORGO. All Rights Reserved. &nbsp;|&nbsp;
      <a href="https://nivorgo.com">Home</a>
      <a href="https://nivorgo.com/#contact">Contact Us</a>
    </p>
  </footer>

</body>
</html>`);
});

// 9. Dynamic sitemap.xml
app.get('/sitemap.xml', (req, res) => {
    const domain = 'https://nivorgo.com';
    const today = new Date().toISOString().split('T')[0];
    
    const productIds = ['keshyadharni', 'shirodhara', 'pratidarunaka', 'pratipalitya', 'keshyapushti'];
    const blogIds = [
        'hair-growth-secrets',
        'science-of-shirodhara',
        'dosha-imbalances-dandruff',
        'melanin-pitta-greying',
        'sourcing-fresh-herbs',
        'biotin-keratin-night-repair'
    ];
    
    const staticPaths = ['/', '/about', '/why-ayurveda', '/products'];
    
    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
    
    // Add static paths
    staticPaths.forEach(path => {
        const priority = path === '/' ? '1.0' : '0.6';
        const changeFreq = path === '/' ? 'daily' : 'weekly';
        xml += `  <url>\n`;
        xml += `    <loc>${domain}${path}</loc>\n`;
        xml += `    <lastmod>${today}</lastmod>\n`;
        xml += `    <changefreq>${changeFreq}</changefreq>\n`;
        xml += `    <priority>${priority}</priority>\n`;
        xml += `  </url>\n`;
    });
    
    // Add product paths
    productIds.forEach(id => {
        xml += `  <url>\n`;
        xml += `    <loc>${domain}/moreinfo/${id}</loc>\n`;
        xml += `    <lastmod>${today}</lastmod>\n`;
        xml += `    <changefreq>weekly</changefreq>\n`;
        xml += `    <priority>0.8</priority>\n`;
        xml += `  </url>\n`;
    });
    
    // Add blog paths
    blogIds.forEach(id => {
        xml += `  <url>\n`;
        xml += `    <loc>${domain}/blog/${id}</loc>\n`;
        xml += `    <lastmod>${today}</lastmod>\n`;
        xml += `    <changefreq>weekly</changefreq>\n`;
        xml += `    <priority>0.6</priority>\n`;
        xml += `  </url>\n`;
    });
    
    xml += `</urlset>\n`;
    
    res.header('Content-Type', 'application/xml');
    res.status(200).send(xml);
});

// Start Server
app.listen(PORT, () => {
    console.log(`🚀 Nivorgo Backend running on http://localhost:${PORT}`);
});

