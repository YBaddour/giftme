
require('dotenv').config();
const express = require("express");
const { Pool } = require("pg");
const bodyParser = require("body-parser");
const session = require("express-session");
const bcrypt = require("bcrypt");
const { DateTime } = require("luxon");
const escapeHTML = require("escape-html");



const app = express();
const PORT = process.env.PORT || 3000;

// ------------------- PostgreSQL Setup -------------------
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  host: process.env.PGHOST, // ensures IPv4 is used.
});


// Optional: test connection
pool.query("SELECT NOW()", (err, res) => {
  if (err) console.error("DB connection error:", err);
  else console.log("PostgreSQL connected at:", res.rows[0].now);
});

app.use(bodyParser.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "super-secret-key-change-this",
    resave: false,
    saveUninitialized: false,
  })
);

app.set("view engine", "ejs");
app.set("views", __dirname + "/views");

// ------------------- Helpers -------------------
function isAuthenticated(req, res, next) {
  if (req.session.user) return next();
  res.redirect("/login");
}

function isAdmin(req, res, next) {
  if (req.session.role === "admin") return next();
  res.send("Access denied");
}

function safe(str) {
  return escapeHTML(String(str));
}

function getIsraeliTime() {
  return DateTime.now().setZone("Asia/Jerusalem").toFormat("yyyy-LL-dd HH:mm:ss");
}

// ------------------- PostgreSQL Table Creation -------------------
async function createTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      username TEXT PRIMARY KEY,
      password TEXT,
      role TEXT
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      initial_balance NUMERIC,
      balance NUMERIC
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS history (
      id SERIAL PRIMARY KEY,
      card_id TEXT,
      amount_used NUMERIC,
      pre_tran NUMERIC,
      post_tran NUMERIC,
      username TEXT,
      date TIMESTAMP
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_logs (
      id SERIAL PRIMARY KEY,
      action TEXT,
      admin TEXT,
      date TIMESTAMP
    );
  `);
}
createTables();

// Redirect root to login
app.get("/", (req, res) => {
  res.redirect("/login");
});



// ------------------- Login / Logout -------------------
app.get("/login", (req, res) => {
  res.render("layout", {
    title: "Login",
    user: "guest",
    role: "guest",
    body: `
      <h2>Login</h2>
      <form method="POST" action="/login">
        Username: <input name="username" required><br><br>
        Password: <input name="password" type="password" required><br><br>
        <button type="submit">Login</button>
      </form>
    `,
  });
});

app.post("/login", async (req, res) => {
  const { username, password } = req.body;
  try {
    const result = await pool.query("SELECT * FROM users WHERE username=$1", [username]);
    const user = result.rows[0];
    if (!user) return res.send("Invalid username or password");

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.send("Invalid username or password");

    req.session.user = user.username;
    req.session.role = user.role;

    res.redirect(user.role === "admin" ? "/admin" : "/redeem");
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

app.get("/logout", (req, res) => {
  req.session.destroy();
  res.render("layout", {
    title: "Logged Out",
    user: "guest",
    role: "guest",
    body: "Logged out. <a href='/login'>Login again</a>",
  });
});

// ------------------- Admin Dashboard -------------------
app.get("/admin", isAuthenticated, isAdmin, (req, res) => {
  res.render("layout", {
    title: "Admin Dashboard",
    user: req.session.user,
    role: req.session.role,
    body: "" // Only + buttons will appear from layout.ejs
  });
});

// ------------------- Add Card -------------------
app.get("/admin/cards/new", isAuthenticated, isAdmin, (req, res) => {
  res.render("layout", {
    title: "Add New Card",
    user: req.session.user,
    role: req.session.role,
    body: `
      <h2>Add New Card</h2>
      <form method="POST" action="/admin/cards/new">
        Card ID: <input name="cardId" required><br><br>
        Initial Balance: <input name="balance" type="number" step="0.01" required><br><br>
        <button type="submit">Create Card</button>
      </form>
    `,
  });
});

app.post("/admin/cards/new", isAuthenticated, isAdmin, async (req, res) => {
  const { cardId, balance } = req.body;
  const amt = parseFloat(balance);

  try {
    const existing = await pool.query("SELECT * FROM cards WHERE id=$1", [cardId]);
    if (existing.rows.length > 0) {
      return res.render("layout", {
        title: "Add New Card",
        user: req.session.user,
        role: req.session.role,
        body: `
          <h2>Add New Card</h2>
          <p class="error">Card ID already exists!</p>
          <form method="POST" action="/admin/cards/new">
            Card ID: <input name="cardId" value="${safe(cardId)}" required><br><br>
            Initial Balance: <input name="balance" type="number" step="0.01" value="${amt}" required><br><br>
            <button type="submit">Create Card</button>
          </form>
        `,
      });
    }

    await pool.query(
      "INSERT INTO cards (id, balance, initial_balance) VALUES ($1,$2,$3)",
      [cardId, amt, amt]
    );
    await pool.query(
      "INSERT INTO admin_logs (action, admin, date) VALUES ($1,$2,$3)",
      [`Added card ${cardId} with balance ${amt}`, req.session.user, getIsraeliTime()]
    );

    res.render("layout", {
      title: "Add New Card",
      user: req.session.user,
      role: req.session.role,
      body: `<p class="success">Card ${cardId} added successfully!</p>
             <a href="/admin">Back to Dashboard</a>`,
    });
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Add Staff / Business -------------------
app.get("/admin/staff/new", isAuthenticated, isAdmin, (req, res) => {
  res.render("layout", {
    title: "Add Staff / Business",
    user: req.session.user,
    role: req.session.role,
    body: `
      <h2>Add New Staff / Business</h2>
      <form method="POST" action="/admin/staff/new">
        Username: <input name="username" required><br><br>
        Password: <input name="password" type="password" required><br><br>
        <button type="submit">Create Staff / Business</button>
      </form>
    `,
  });
});

app.post("/admin/staff/new", isAuthenticated, isAdmin, async (req, res) => {
  const { username, password } = req.body;
  const hash = await bcrypt.hash(password, 10);
  try {
    await pool.query(
      "INSERT INTO users (username, password, role) VALUES ($1,$2,'staff')",
      [username, hash]
    );
    await pool.query(
      "INSERT INTO admin_logs (action, admin, date) VALUES ($1,$2,$3)",
      [`Created staff: ${username}`, req.session.user, getIsraeliTime()]
    );

    res.render("layout", {
      title: "Add Staff / Business",
      user: req.session.user,
      role: req.session.role,
      body: `<p class="success">Staff ${username} created successfully!</p>
             <a href="/admin">Back to Dashboard</a>`,
    });
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Redeem -------------------
app.get("/redeem", isAuthenticated, (req, res) => {
  res.render("layout", {
    title: "Redeem Gift Card",
    user: req.session.user,
    role: req.session.role,
    body: `
      <h2>Redeem Gift Card</h2>
      <form method="POST" action="/redeem">
        Card ID: <input name="cardId" required><br><br>
        Amount: <input name="amount" type="number" step="0.01" required><br><br>
        <button type="submit">Redeem</button>
      </form>
      <p><a href="/history">View History</a></p>
    `,
  });
});

app.post("/redeem", isAuthenticated, async (req, res) => {
  const { cardId, amount } = req.body;
  const amt = parseFloat(amount);

  if (amt <= 0) {
    return res.render("layout", {
      title: "Redeem Gift Card",
      user: req.session.user,
      role: req.session.role,
      body: `<h2>Redeem Gift Card</h2>
             <p class="error">Amount must be greater than 0!</p>
             <form method="POST" action="/redeem">
               Card ID: <input name="cardId" value="${safe(cardId)}" required><br><br>
               Amount: <input name="amount" type="number" step="0.01" value="${amt}" required><br><br>
               <button type="submit">Redeem</button>
             </form>
             <p><a href="/history">View History</a></p>`,
    });
  }

  try {
    const cardRes = await pool.query("SELECT balance FROM cards WHERE id=$1", [cardId]);
    if (cardRes.rows.length === 0) return res.send("Card not found");

    const pre_tran = parseFloat(cardRes.rows[0].balance);
    if (pre_tran < amt) {
      return res.render("layout", {
        title: "Redeem Gift Card",
        user: req.session.user,
        role: req.session.role,
        body: `<p class="error">Not enough balance!</p><a href="/redeem">Back</a>`,
      });
    }

    const post_tran = pre_tran - amt;

    await pool.query("BEGIN");
    await pool.query("UPDATE cards SET balance=$1 WHERE id=$2", [post_tran, cardId]);
    await pool.query(
      `INSERT INTO history (card_id, amount_used, pre_tran, post_tran, username, date)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [cardId, amt, pre_tran, post_tran, req.session.user, getIsraeliTime()]
    );
    await pool.query("COMMIT");

    res.render("layout", {
      title: "Redeem Gift Card",
      user: req.session.user,
      role: req.session.role,
      body: `<p class="success">Transaction complete! Pre-tran: ${pre_tran}, Post-tran: ${post_tran}</p>
             <a href="/redeem">Back</a>`,
    });
  } catch (err) {
    await pool.query("ROLLBACK");
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Transaction History -------------------
app.get("/history", isAuthenticated, async (req, res) => {
  const filter = req.query.filter || "all";
  const now = DateTime.now().setZone("Asia/Jerusalem");
  let startDate;

  switch (filter) {
    case "1d": startDate = now.minus({ days: 1 }); break;
    case "3d": startDate = now.minus({ days: 3 }); break;
    case "1w": startDate = now.minus({ weeks: 1 }); break;
    case "1m": startDate = now.minus({ months: 1 }); break;
    case "1y": startDate = now.minus({ years: 1 }); break;
    default: startDate = DateTime.fromMillis(0);
  }

  try {
    let query = "SELECT * FROM history WHERE date >= $1 ORDER BY date DESC";
    let params = [startDate.toFormat("yyyy-LL-dd HH:mm:ss")];

    if (req.session.role !== "admin") {
      query = "SELECT * FROM history WHERE username=$1 AND date >= $2 ORDER BY date DESC";
      params = [req.session.user, startDate.toFormat("yyyy-LL-dd HH:mm:ss")];
    }

    const result = await pool.query(query, params);

    let table = `<p>Filter: 
      <a href="/history?filter=1d">Last Day</a> | 
      <a href="/history?filter=3d">Last 3 Days</a> | 
      <a href="/history?filter=1w">Last Week</a> | 
      <a href="/history?filter=1m">Last Month</a> | 
      <a href="/history?filter=1y">Last Year</a> | 
      <a href="/history?filter=all">All</a>
    </p>`;

    table += `<table>
      <tr><th>ID</th><th>Card ID</th><th>Amount</th><th>Pre-Tran</th><th>Post-Tran</th><th>Status</th><th>User</th><th>Date</th></tr>`;

    result.rows.forEach(r => {
      const status = r.post_tran > 0 ? "Active" : "Inactive";
      table += `<tr class="${status.toLowerCase()}">
        <td>${r.id}</td>
        <td>${safe(r.card_id)}</td>
        <td>${r.amount_used}</td>
        <td>${r.pre_tran}</td>
        <td>${r.post_tran}</td>
        <td>${status}</td>
        <td>${safe(r.username)}</td>
        <td>${r.date}</td>
      </tr>`;
    });

    table += "</table>";

    res.render("layout", {
      title: "Transaction History",
      user: req.session.user,
      role: req.session.role,
      body: table,
    });
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Admin Cards -------------------
app.get("/cards", isAuthenticated, isAdmin, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM cards");
    let table = `<table>
      <tr><th>Card ID</th><th>Initial Balance</th><th>Current Balance</th><th>Status</th></tr>`;
    result.rows.forEach(r => {
      const status = r.balance > 0 ? "Active" : "Inactive";
      table += `<tr class="${status.toLowerCase()}">
        <td>${safe(r.id)}</td>
        <td>${r.initial_balance}</td>
        <td>${r.balance}</td>
        <td>${status}</td>
      </tr>`;
    });
    table += "</table>";

    res.render("layout", {
      title: "Cards History",
      user: req.session.user,
      role: req.session.role,
      body: table,
    });
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Admin Accounts -------------------
app.get("/accounts", isAuthenticated, isAdmin, async (req, res) => {
  try {
    const result = await pool.query("SELECT username, password, role FROM users");
    let table = `<table>
      <tr><th>Username</th><th>Password Hash</th><th>Role</th></tr>`;
    result.rows.forEach(r => {
      table += `<tr>
        <td>${safe(r.username)}</td>
        <td>${safe(r.password)}</td>
        <td>${r.role}</td>
      </tr>`;
    });
    table += "</table>";

    res.render("layout", {
      title: "Accounts History",
      user: req.session.user,
      role: req.session.role,
      body: table,
    });
  } catch (err) {
    console.error(err);
    res.send("Database error");
  }
});

// ------------------- Start Server -------------------
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
