/**
 * Nivorgo – MongoDB → Supabase data migration script
 * Run ONCE from your local machine after creating the Supabase schema.
 *
 * Usage:
 *   node migrate.js
 *
 * Requirements:
 *   npm install mongoose @supabase/supabase-js dotenv
 *
 * Set the env vars below (or add to .env):
 *   MONGODB_URI           – your existing Mongo URI
 *   SUPABASE_URL          – Project URL from Supabase dashboard
 *   SUPABASE_SERVICE_KEY  – service_role key (Settings → API)
 */

require('dotenv').config({ path: '../backend/.env' });
const mongoose = require('mongoose');
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL        = process.env.SUPABASE_URL        || 'https://YOUR_REF.supabase.co';
const SUPABASE_SERVICE_KEY= process.env.SUPABASE_SERVICE_KEY|| 'YOUR_SERVICE_ROLE_KEY';
const MONGODB_URI         = process.env.MONGODB_URI;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ── Mongoose models (copy from server.js) ─────────────────────
const UserSchema = new mongoose.Schema({
  name: String, email: String, password: String,
  isVerified: Boolean, otp: String,
  address: { street: String, city: String, zipCode: String, state: String, mobile_number: String },
  cart: [{ name: String, price: Number, quantity: Number }]
});
const OrderSchema = new mongoose.Schema({
  userId: mongoose.Schema.Types.ObjectId,
  items: Array, totalAmount: Number,
  shippingAddress: { street: String, city: String, zipCode: String, state: String, mobile_number: String },
  status: String, createdAt: Date
});
const User  = mongoose.model('User',  UserSchema);
const Order = mongoose.model('Order', OrderSchema);

// ── Map: Mongo ObjectId → Supabase UUID ───────────────────────
const userIdMap = new Map();

async function migrateUsers() {
  const users = await User.find({});
  console.log(`\n📦 Migrating ${users.length} users...`);

  for (const u of users) {
    const payload = {
      name:           u.name,
      email:          u.email,
      password_hash:  u.password,          // already bcrypt-hashed
      is_verified:    u.isVerified ?? false,
      otp:            u.otp ?? null,
      street:         u.address?.street        ?? '',
      city:           u.address?.city          ?? '',
      zip_code:       u.address?.zipCode       ?? '',
      state:          u.address?.state         ?? '',
      mobile_number:  u.address?.mobile_number ?? '',
      cart:           u.cart ?? [],
    };

    const { data, error } = await supabase.from('users').insert(payload).select('id').single();
    if (error) {
      console.error(`  ❌ User ${u.email}:`, error.message);
    } else {
      userIdMap.set(u._id.toString(), data.id);
      console.log(`  ✅ ${u.email} → ${data.id}`);
    }
  }
}

async function migrateOrders() {
  const orders = await Order.find({});
  console.log(`\n📦 Migrating ${orders.length} orders...`);

  for (const o of orders) {
    const supabaseUserId = userIdMap.get(o.userId?.toString());
    const payload = {
      user_id:          supabaseUserId ?? null,
      items:            o.items,
      total_amount:     o.totalAmount,
      shipping_address: o.shippingAddress ?? {},
      status:           o.status ?? 'Pending',
      created_at:       o.createdAt ?? new Date(),
    };

    const { error } = await supabase.from('orders').insert(payload);
    if (error) console.error(`  ❌ Order ${o._id}:`, error.message);
    else       console.log(`  ✅ Order ${o._id} migrated`);
  }
}

(async () => {
  if (!MONGODB_URI) { console.error('MONGODB_URI not set'); process.exit(1); }
  await mongoose.connect(MONGODB_URI);
  console.log('🍃 MongoDB connected');

  await migrateUsers();
  await migrateOrders();

  console.log('\n🎉 Migration complete!');
  await mongoose.disconnect();
  process.exit(0);
})();
