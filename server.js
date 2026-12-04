require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const path = require("path");

const required = ["DATABASE_URL","JWT_SECRET","PAYSTACK_SECRET_KEY","APP_URL","ADMIN_EMAIL"];
for (const key of required) if (!process.env[key]) console.warn(`Missing environment setting: ${key}`);
if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) throw new Error("JWT_SECRET must be at least 32 characters.");

const app = express();
const pool = new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.NODE_ENV==="production"?{rejectUnauthorized:false}:undefined});
app.set("trust proxy", 1);
app.use(helmet({contentSecurityPolicy:false}));
app.use(cookieParser());

// Paystack signs the exact raw webhook request body. Keep this route before express.json().
app.post("/api/paystack/webhook", express.raw({type:"application/json"}), async (req,res)=>{
  try {
    const signature=req.headers["x-paystack-signature"];
    const expected=crypto.createHmac("sha512",process.env.PAYSTACK_SECRET_KEY||"").update(req.body).digest("hex");
    if(!signature || !crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected))) return res.sendStatus(401);
    const event=JSON.parse(req.body.toString("utf8"));
    if(event.event==="charge.success") await markPaymentSuccessful(event.data.reference,event.data);
    return res.sendStatus(200);
  } catch(e) { console.error("Webhook error",e); return res.sendStatus(400); }
});
app.use(express.json({limit:"100kb"}));
app.use(express.static(path.join(__dirname,"public")));
app.use("/api/auth",rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false}));

async function initDb(){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS users(
  id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
 );
 CREATE TABLE IF NOT EXISTS products(
  id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
  category TEXT DEFAULT 'General', price_kobo INTEGER NOT NULL CHECK(price_kobo>=0),
  image_url TEXT DEFAULT '', stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0),
  active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT NOW()
 );
 CREATE TABLE IF NOT EXISTS orders(
  id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id),
  reference TEXT UNIQUE NOT NULL, amount_kobo INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', customer_name TEXT NOT NULL,
  phone TEXT NOT NULL, address TEXT NOT NULL, items JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
 );
 `);
 const n=await pool.query("SELECT COUNT(*)::int AS n FROM products");
 if(n.rows[0].n===0){
  const seed=[
   ["Wireless Headphones","Comfortable wireless headphones","Electronics",1850000,"",15],
   ["Smart Watch","Everyday smart watch","Electronics",2200000,"",12],
   ["Men's Sneakers","Casual everyday sneakers","Fashion",2800000,"",10],
   ["Ladies Handbag","Stylish everyday handbag","Fashion",1950000,"",8],
   ["Skin Care Set","Daily skincare essentials","Beauty",1250000,"",20],
   ["Bluetooth Speaker","Portable Bluetooth speaker","Electronics",1600000,"",9]
  ];
  for(const p of seed) await pool.query("INSERT INTO products(name,description,category,price_kobo,image_url,stock) VALUES($1,$2,$3,$4,$5,$6)",p);
 }
}
function signToken(user){return jwt.sign({id:user.id,email:user.email,name:user.name},process.env.JWT_SECRET,{expiresIn:"7d"});}
function setAuth(res,user){res.cookie("bw_session",signToken(user),{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",maxAge:7*24*60*60*1000});}
function auth(req,res,next){
 try{const token=req.cookies.bw_session;if(!token)return res.status(401).json({error:"Please sign in."});req.user=jwt.verify(token,process.env.JWT_SECRET);next();}
 catch{return res.status(401).json({error:"Your session expired. Please sign in again."});}
}
function admin(req,res,next){if(!req.user||req.user.email.toLowerCase()!==String(process.env.ADMIN_EMAIL||"").toLowerCase())return res.status(403).json({error:"Admin access only."});next();}
function safeUser(u){return {id:u.id,name:u.name,email:u.email};}

app.get("/api/health",(req,res)=>res.json({ok:true,store:"Blue Way"}));
app.post("/api/auth/register",async(req,res)=>{
 try{
  const name=String(req.body.name||"").trim(),email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
  if(name.length<2||name.length>80||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<8)return res.status(400).json({error:"Enter a valid name and email. Password must be at least 8 characters."});
  const hash=await bcrypt.hash(password,12);
  const q=await pool.query("INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email",[name,email,hash]);
  setAuth(res,q.rows[0]);res.json({user:safeUser(q.rows[0])});
 }catch(e){if(e.code==="23505")return res.status(409).json({error:"That email is already registered."});console.error(e);res.status(500).json({error:"Could not create account."});}
});
app.post("/api/auth/login",async(req,res)=>{
 try{
  const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
  const q=await pool.query("SELECT * FROM users WHERE email=$1",[email]);
  if(!q.rowCount||!(await bcrypt.compare(password,q.rows[0].password_hash)))return res.status(401).json({error:"Email or password is incorrect."});
  setAuth(res,q.rows[0]);res.json({user:safeUser(q.rows[0])});
 }catch(e){console.error(e);res.status(500).json({error:"Could not sign in."});}
});
app.post("/api/auth/logout",(req,res)=>{res.clearCookie("bw_session",{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax"});res.json({ok:true});});
app.get("/api/me",auth,(req,res)=>res.json({user:{id:req.user.id,name:req.user.name,email:req.user.email},isAdmin:req.user.email.toLowerCase()===String(process.env.ADMIN_EMAIL||"").toLowerCase()}));

app.get("/api/products",async(req,res)=>{
 try{const q=await pool.query("SELECT id,name,description,category,price_kobo,image_url,stock FROM products WHERE active=TRUE ORDER BY id DESC");res.json({products:q.rows});}
 catch(e){console.error(e);res.status(500).json({error:"Could not load products."});}
});
app.post("/api/admin/products",auth,admin,async(req,res)=>{
 try{
  const {name,description="",category="General",image_url="",stock=0}=req.body,price=Number(req.body.price_naira),qty=Number(stock);
  if(!name||!Number.isFinite(price)||price<0||!Number.isInteger(qty)||qty<0)return res.status(400).json({error:"Enter a product name, valid price and stock quantity."});
  const q=await pool.query("INSERT INTO products(name,description,category,price_kobo,image_url,stock) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[String(name).slice(0,120),String(description).slice(0,1000),String(category).slice(0,60),Math.round(price*100),String(image_url).slice(0,1000),qty]);
  res.json({product:q.rows[0]});
 }catch(e){console.error(e);res.status(500).json({error:"Could not save product."});}
});
app.patch("/api/admin/products/:id",auth,admin,async(req,res)=>{
 try{const {stock,active}=req.body;const q=await pool.query("UPDATE products SET stock=COALESCE($1,stock),active=COALESCE($2,active) WHERE id=$3 RETURNING *",[stock===undefined?null:Number(stock),active===undefined?null:Boolean(active),req.params.id]);if(!q.rowCount)return res.status(404).json({error:"Product not found."});res.json({product:q.rows[0]});}
 catch(e){console.error(e);res.status(500).json({error:"Could not update product."});}
});
app.get("/api/orders",auth,async(req,res)=>{
 const isAdmin=req.user.email.toLowerCase()===String(process.env.ADMIN_EMAIL||"").toLowerCase();
 try{const q=isAdmin?await pool.query("SELECT o.*,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC"):await pool.query("SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC",[req.user.id]);res.json({orders:q.rows});}
 catch(e){console.error(e);res.status(500).json({error:"Could not load orders."});}
});
app.patch("/api/admin/orders/:id",auth,admin,async(req,res)=>{
 const allowed=["paid","processing","shipped","delivered","cancelled"];
 if(!allowed.includes(req.body.status))return res.status(400).json({error:"Invalid order status."});
 try{const q=await pool.query("UPDATE orders SET status=$1 WHERE id=$2 RETURNING *",[req.body.status,req.params.id]);if(!q.rowCount)return res.status(404).json({error:"Order not found."});res.json({order:q.rows[0]});}
 catch(e){console.error(e);res.status(500).json({error:"Could not update order."});}
});

app.post("/api/checkout",auth,async(req,res)=>{
 const {items,customer_name,phone,address}=req.body;
 if(!Array.isArray(items)||!items.length||items.length>30||!customer_name||!phone||!address)return res.status(400).json({error:"Add items and complete your delivery details."});
 if(!process.env.PAYSTACK_SECRET_KEY)return res.status(503).json({error:"Payments are not configured yet."});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  let total=0,verifiedItems=[];
  for(const item of items){
   const id=Number(item.id),qty=Number(item.qty);
   if(!Number.isInteger(id)||!Number.isInteger(qty)||qty<1||qty>20)throw new Error("Invalid cart item.");
   const q=await client.query("SELECT id,name,price_kobo,stock FROM products WHERE id=$1 AND active=TRUE FOR UPDATE",[id]);
   if(!q.rowCount||q.rows[0].stock<qty)throw new Error("A product is unavailable or has insufficient stock.");
   const p=q.rows[0];total+=p.price_kobo*qty;verifiedItems.push({id:p.id,name:p.name,price_kobo:p.price_kobo,qty});
  }
  if(total<=0||total>1000000000)throw new Error("Invalid order total.");
  const reference="BW-"+crypto.randomUUID();
  const inserted=await client.query("INSERT INTO orders(user_id,reference,amount_kobo,status,customer_name,phone,address,items) VALUES($1,$2,$3,'pending',$4,$5,$6,$7) RETURNING id,reference,amount_kobo",[req.user.id,reference,total,String(customer_name).slice(0,100),String(phone).slice(0,40),String(address).slice(0,500),JSON.stringify(verifiedItems)]);
  await client.query("COMMIT");
  const response=await fetch("https://api.paystack.co/transaction/initialize",{method:"POST",headers:{"Authorization":`Bearer ${process.env.PAYSTACK_SECRET_KEY}`,"Content-Type":"application/json"},body:JSON.stringify({email:req.user.email,amount:total,reference,callback_url:`${process.env.APP_URL.replace(/\/$/,"")}/?payment=verify`,metadata:{order_id:inserted.rows[0].id,custom_fields:[{display_name:"Store",variable_name:"store",value:"Blue Way"}]}})});
  const data=await response.json();
  if(!response.ok||!data.status)throw new Error(data.message||"Could not start payment.");
  res.json({authorization_url:data.data.authorization_url,reference,order_id:inserted.rows[0].id});
 }catch(e){await client.query("ROLLBACK").catch(()=>{});console.error(e);res.status(400).json({error:e.message||"Could not create checkout."});}
 finally{client.release();}
});
async function markPaymentSuccessful(reference,paymentData){
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const q=await client.query("SELECT * FROM orders WHERE reference=$1 FOR UPDATE",[reference]);
  if(!q.rowCount){await client.query("ROLLBACK");return;}
  const order=q.rows[0];
  if(order.status!=="pending"){await client.query("COMMIT");return;}
  if(Number(paymentData.amount)!==Number(order.amount_kobo)||paymentData.currency!=="NGN")throw new Error("Payment amount/currency mismatch.");
  await client.query("UPDATE orders SET status='paid' WHERE reference=$1",[reference]);
  for(const item of order.items) await client.query("UPDATE products SET stock=GREATEST(stock-$1,0) WHERE id=$2",[item.qty,item.id]);
  await client.query("COMMIT");
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}
 finally{client.release();}
}
app.get("/api/paystack/verify/:reference",auth,async(req,res)=>{
 try{
  const order=await pool.query("SELECT * FROM orders WHERE reference=$1 AND user_id=$2",[req.params.reference,req.user.id]);
  if(!order.rowCount)return res.status(404).json({error:"Order not found."});
  const response=await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(req.params.reference)}`,{headers:{Authorization:`Bearer ${process.env.PAYSTACK_SECRET_KEY}`}});
  const data=await response.json();
  if(!response.ok||!data.status)return res.status(400).json({error:"Could not verify payment."});
  if(data.data.status==="success")await markPaymentSuccessful(req.params.reference,data.data);
  const updated=await pool.query("SELECT reference,status,amount_kobo FROM orders WHERE reference=$1",[req.params.reference]);
  res.json({order:updated.rows[0]});
 }catch(e){console.error(e);res.status(500).json({error:"Payment verification failed."});}
});

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
const port=process.env.PORT||3000;
initDb().then(()=>app.listen(port,()=>console.log(`Blue Way running on port ${port}`))).catch(e=>{console.error("Database setup failed",e);process.exit(1);});
