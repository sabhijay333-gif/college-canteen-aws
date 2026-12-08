// Unified API & Auth Layer for CampusBite
// Supports both live AWS (Cognito + API Gateway + S3) and Local Demo Mode (localStorage).

(function () {
  const CFG = window.CANTEEN_CONFIG;
  const STORAGE_KEYS = {
    MENU: "canteen_demo_menu_v1",
    ORDERS: "canteen_demo_orders_v1",
    SNS: "canteen_demo_sns_v1",
    TOKEN_SEQ: "canteen_demo_seq_v1",
    SESSION: "canteen_demo_session_v1",
    USERS: "canteen_demo_users_v1"
  };

  const DEFAULT_MENU = [
    { itemId: "item_samosa_01", name: "Crispy Aloo Samosa (2 pcs)", category: "Snacks", price: 30, isAvailable: true, imageUrl: "" },
    { itemId: "item_vadapav_02", name: "Mumbai Vada Pav", category: "Snacks", price: 25, isAvailable: true, imageUrl: "" },
    { itemId: "item_sandwich_03", name: "Grilled Cheese Sandwich", category: "Snacks", price: 55, isAvailable: true, imageUrl: "" },
    { itemId: "item_dosa_04", name: "Masala Dosa with Chutney", category: "Meals", price: 65, isAvailable: true, imageUrl: "" },
    { itemId: "item_thali_05", name: "Student Veg Thali", category: "Meals", price: 90, isAvailable: true, imageUrl: "" },
    { itemId: "item_friedrice_06", name: "Veg Schezwan Fried Rice", category: "Meals", price: 80, isAvailable: true, imageUrl: "" },
    { itemId: "item_chai_07", name: "Masala Chai", category: "Beverages", price: 15, isAvailable: true, imageUrl: "" },
    { itemId: "item_coldcoffee_08", name: "Iced Cold Coffee", category: "Beverages", price: 50, isAvailable: true, imageUrl: "" },
    { itemId: "item_mango_09", name: "Fresh Mango Lassi", category: "Beverages", price: 45, isAvailable: true, imageUrl: "" }
  ];

  function isDemoMode() {
    if (CFG.MODE === "DEMO") return true;
    if (CFG.MODE === "AWS") return false;
    return (
      !CFG.API_BASE_URL ||
      CFG.API_BASE_URL.includes("YOUR_API_ID") ||
      !CFG.COGNITO_USER_POOL_ID ||
      CFG.COGNITO_USER_POOL_ID.includes("YOURPOOLID")
    );
  }

  function decodeJwtPayload(token) {
    const part = token.split(".")[1];
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(decodeURIComponent(escape(atob(base64))));
  }

  function primaryRole(groups) {
    if (groups.includes("Admin")) return "Admin";
    if (groups.includes("Staff")) return "Staff";
    return "Student";
  }

  // -------------------- Demo Storage Helpers --------------------
  function initDemoStore() {
    if (!localStorage.getItem(STORAGE_KEYS.MENU)) {
      localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(DEFAULT_MENU));
    }
    if (!localStorage.getItem(STORAGE_KEYS.ORDERS)) {
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify([]));
    }
    if (!localStorage.getItem(STORAGE_KEYS.SNS)) {
      localStorage.setItem(STORAGE_KEYS.SNS, JSON.stringify([]));
    }
  }

  function readJson(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val ? JSON.parse(val) : fallback;
    } catch {
      return fallback;
    }
  }

  function pushSnsEvent(topic, subject, message) {
    const logs = readJson(STORAGE_KEYS.SNS, []);
    logs.unshift({
      id: "sns_" + Date.now(),
      topic,
      subject,
      message,
      timestamp: new Date().toLocaleTimeString()
    });
    localStorage.setItem(STORAGE_KEYS.SNS, JSON.stringify(logs.slice(0, 30)));
  }

  // -------------------- Cognito Helpers --------------------
  function getUserPool() {
    if (!window.AmazonCognitoIdentity) {
      throw new Error("Amazon Cognito SDK failed to load. Check internet connection.");
    }
    return new window.AmazonCognitoIdentity.CognitoUserPool({
      UserPoolId: CFG.COGNITO_USER_POOL_ID,
      ClientId: CFG.COGNITO_CLIENT_ID
    });
  }

  // Build the app's session object from a Cognito session (ID token claims carry the groups).
  function buildAwsSession(cognitoSession, fallbackEmail) {
    const idToken = cognitoSession.getIdToken().getJwtToken();
    const claims = decodeJwtPayload(idToken);
    const groups = claims["cognito:groups"] || ["Student"];
    cachedAwsSession = {
      userId: claims.sub,
      email: claims.email || fallbackEmail,
      groups,
      role: primaryRole(groups),
      idToken
    };
    return cachedAwsSession;
  }

  // Return a valid ID token. getSession() uses the refresh token to get new
  // ID/access tokens once the old ones expire (default: after 1 hour).
  function getFreshIdToken() {
    return new Promise((resolve, reject) => {
      const cognitoUser = getUserPool().getCurrentUser();
      if (!cognitoUser) return reject(new Error("Please sign in first."));
      cognitoUser.getSession((err, session) => {
        if (err || !session || !session.isValid()) {
          cachedAwsSession = null;
          return reject(new Error("Your session has expired. Please log in again."));
        }
        resolve(buildAwsSession(session, cognitoUser.getUsername()).idToken);
      });
    });
  }

  async function awsRequest(path, method = "GET", body = null) {
    const idToken = await getFreshIdToken();
    const opts = {
      method,
      headers: {
        Authorization: idToken,
        "Content-Type": "application/json"
      }
    };
    if (body !== null) opts.body = JSON.stringify(body);

    const res = await fetch(CFG.API_BASE_URL.replace(/\/$/, "") + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error("Not authorized (401). Please log out and log in again.");
      }
      throw new Error(data.error || data.message || `Request failed (${res.status})`);
    }
    return data;
  }

  let cachedAwsSession = null;
  // Cognito user waiting to set a permanent password (admin-created accounts).
  let pendingNewPasswordUser = null;

  window.CanteenAPI = {
    isDemoMode,

    getCachedSession() {
      if (isDemoMode()) {
        return readJson(STORAGE_KEYS.SESSION, null);
      }
      return cachedAwsSession;
    },

    async restoreSession() {
      if (isDemoMode()) {
        initDemoStore();
        return readJson(STORAGE_KEYS.SESSION, null);
      }
      const pool = getUserPool();
      const cognitoUser = pool.getCurrentUser();
      if (!cognitoUser) return null;

      return new Promise((resolve) => {
        cognitoUser.getSession((err, session) => {
          if (err || !session || !session.isValid()) {
            cachedAwsSession = null;
            return resolve(null);
          }
          resolve(buildAwsSession(session, cognitoUser.getUsername()));
        });
      });
    },

    async demoLoginAs(role) {
      initDemoStore();
      const emailMap = {
        Student: "student@college.edu",
        Staff: "kitchen.staff@college.edu",
        Admin: "canteen.admin@college.edu"
      };
      const session = {
        userId: `demo_${role.toLowerCase()}_01`,
        email: emailMap[role] || "student@college.edu",
        groups: [role],
        role
      };
      localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(session));
      return session;
    },

    async signIn(email, password) {
      if (isDemoMode()) {
        initDemoStore();
        const users = readJson(STORAGE_KEYS.USERS, {});
        const existing = users[email];
        if (existing && existing.password !== password) {
          throw new Error("Invalid password for demo account.");
        }
        const role = existing ? existing.role : "Student";
        const session = { userId: `demo_${email}`, email, groups: [role], role };
        localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(session));
        return session;
      }

      const pool = getUserPool();
      const authDetails = new window.AmazonCognitoIdentity.AuthenticationDetails({
        Username: email,
        Password: password
      });
      const cognitoUser = new window.AmazonCognitoIdentity.CognitoUser({
        Username: email,
        Pool: pool
      });

      return new Promise((resolve, reject) => {
        cognitoUser.authenticateUser(authDetails, {
          onSuccess(result) {
            pendingNewPasswordUser = null;
            resolve(buildAwsSession(result, email));
          },
          onFailure(err) {
            reject(new Error(err.message || "Cognito login failed."));
          },
          // Users created in the Cognito console sign in with a temporary
          // password and must choose a permanent one first.
          newPasswordRequired() {
            pendingNewPasswordUser = cognitoUser;
            const err = new Error("Please choose a new password to finish signing in.");
            err.code = "NEW_PASSWORD_REQUIRED";
            reject(err);
          }
        });
      });
    },

    async completeNewPassword(newPassword) {
      if (!pendingNewPasswordUser) {
        throw new Error("No password change pending. Please log in again.");
      }
      const cognitoUser = pendingNewPasswordUser;
      return new Promise((resolve, reject) => {
        // Pass no attributes: email/email_verified can't be sent back here,
        // and the pool has no other required attributes.
        cognitoUser.completeNewPasswordChallenge(newPassword, {}, {
          onSuccess(result) {
            pendingNewPasswordUser = null;
            resolve(buildAwsSession(result, cognitoUser.getUsername()));
          },
          onFailure(err) {
            reject(new Error(err.message || "Could not set new password."));
          }
        });
      });
    },

    async signUp(name, email, password) {
      if (isDemoMode()) {
        initDemoStore();
        const users = readJson(STORAGE_KEYS.USERS, {});
        users[email] = { name, email, password, role: "Student" };
        localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
        return { demoAutoConfirmed: true };
      }

      const pool = getUserPool();
      const attrs = [
        new window.AmazonCognitoIdentity.CognitoUserAttribute({ Name: "email", Value: email }),
        new window.AmazonCognitoIdentity.CognitoUserAttribute({ Name: "name", Value: name })
      ];
      return new Promise((resolve, reject) => {
        pool.signUp(email, password, attrs, null, (err, result) => {
          if (err) return reject(new Error(err.message || "Signup failed."));
          resolve({ userConfirmed: result.userConfirmed });
        });
      });
    },

    async confirmSignUp(email, code) {
      if (isDemoMode()) return { confirmed: true };
      const pool = getUserPool();
      const cognitoUser = new window.AmazonCognitoIdentity.CognitoUser({
        Username: email,
        Pool: pool
      });
      return new Promise((resolve, reject) => {
        cognitoUser.confirmRegistration(code, true, (err) => {
          if (err) return reject(new Error(err.message || "Verification failed."));
          resolve({ confirmed: true });
        });
      });
    },

    signOut() {
      if (isDemoMode()) {
        localStorage.removeItem(STORAGE_KEYS.SESSION);
        return;
      }
      cachedAwsSession = null;
      pendingNewPasswordUser = null;
      try {
        const current = getUserPool().getCurrentUser();
        if (current) current.signOut();
      } catch {
        // ignore if SDK unavailable
      }
    },

    // -------------------- Menu Endpoints --------------------
    async getMenu(category = "All") {
      if (!isDemoMode()) {
        const q = category && category !== "All" ? `?category=${encodeURIComponent(category)}` : "";
        return awsRequest(`/menu${q}`);
      }
      initDemoStore();
      let items = readJson(STORAGE_KEYS.MENU, DEFAULT_MENU);
      if (category && category !== "All") {
        items = items.filter((it) => it.category === category);
      }
      return { items };
    },

    async createMenuItem(payload) {
      if (!isDemoMode()) return awsRequest("/menu", "POST", payload);
      const items = readJson(STORAGE_KEYS.MENU, DEFAULT_MENU);
      const item = {
        itemId: "item_" + Math.random().toString(36).slice(2, 10),
        name: payload.name,
        category: payload.category,
        price: Number(payload.price),
        isAvailable: Boolean(payload.isAvailable),
        imageUrl: payload.imageUrl || "",
        updatedAt: new Date().toISOString()
      };
      items.push(item);
      localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(items));
      return { item };
    },

    async updateMenuItem(itemId, payload) {
      if (!isDemoMode()) return awsRequest(`/menu/${encodeURIComponent(itemId)}`, "PUT", payload);
      const items = readJson(STORAGE_KEYS.MENU, DEFAULT_MENU);
      const idx = items.findIndex((i) => i.itemId === itemId);
      if (idx === -1) throw new Error("Menu item not found.");
      items[idx] = { ...items[idx], ...payload, price: Number(payload.price ?? items[idx].price), updatedAt: new Date().toISOString() };
      localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(items));
      return { item: items[idx] };
    },

    async deleteMenuItem(itemId) {
      if (!isDemoMode()) return awsRequest(`/menu/${encodeURIComponent(itemId)}`, "DELETE");
      const items = readJson(STORAGE_KEYS.MENU, DEFAULT_MENU).filter((i) => i.itemId !== itemId);
      localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(items));
      return { deleted: true, itemId };
    },

    async uploadFoodImage(file) {
      if (!isDemoMode()) {
        const { uploadUrl, imageUrl } = await awsRequest("/menu/upload-url", "POST", {
          contentType: file.type || "image/jpeg"
        });
        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type || "image/jpeg" },
          body: file
        });
        if (!putRes.ok) throw new Error("Failed to upload image to S3 presigned URL.");
        return imageUrl;
      }

      // Demo mode: convert image to a data URL locally
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Failed to read local image file."));
        reader.readAsDataURL(file);
      });
    },

    // -------------------- Order Endpoints --------------------
    async placeOrder(items, paymentMode) {
      if (!isDemoMode()) return awsRequest("/orders", "POST", { items, paymentMode });

      const session = this.getCachedSession();
      const menu = readJson(STORAGE_KEYS.MENU, DEFAULT_MENU);
      const orderItems = [];
      let totalAmount = 0;

      for (const reqItem of items) {
        const found = menu.find((m) => m.itemId === reqItem.itemId);
        if (!found || !found.isAvailable) {
          throw new Error(`Item '${found ? found.name : reqItem.itemId}' is unavailable.`);
        }
        totalAmount += Number(found.price) * reqItem.qty;
        orderItems.push({
          itemId: found.itemId,
          name: found.name,
          qty: reqItem.qty,
          price: Number(found.price)
        });
      }

      const seq = Number(localStorage.getItem(STORAGE_KEYS.TOKEN_SEQ) || "0") + 1;
      localStorage.setItem(STORAGE_KEYS.TOKEN_SEQ, String(seq));
      const tokenNo = `#A${String(seq).padStart(3, "0")}`;
      const now = new Date().toISOString();

      const order = {
        orderId: "ord_" + Date.now().toString(36),
        userId: session.userId,
        userEmail: session.email,
        tokenNo,
        items: orderItems,
        totalAmount,
        status: "PLACED",
        paymentMode,
        createdAt: now,
        updatedAt: now
      };

      const orders = readJson(STORAGE_KEYS.ORDERS, []);
      orders.unshift(order);
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));

      const summary = orderItems.map((i) => `${i.name} x${i.qty}`).join(", ");
      pushSnsEvent(
        "Staff Topic (New Order)",
        `New Order ${tokenNo}`,
        `${summary} — Total ₹${totalAmount} (${paymentMode})`
      );

      return { order };
    },

    async getMyOrders() {
      if (!isDemoMode()) return awsRequest("/orders/my");
      const session = this.getCachedSession();
      const orders = readJson(STORAGE_KEYS.ORDERS, []);
      return { orders: orders.filter((o) => o.userId === session.userId) };
    },

    async getOrder(orderId) {
      if (!isDemoMode()) return awsRequest(`/orders/${encodeURIComponent(orderId)}`);
      const orders = readJson(STORAGE_KEYS.ORDERS, []);
      const order = orders.find((o) => o.orderId === orderId);
      if (!order) throw new Error("Order not found.");
      return { order };
    },

    async listOrders(status = "PLACED") {
      if (!isDemoMode()) {
        const q = status ? `?status=${encodeURIComponent(status)}` : "";
        return awsRequest(`/orders${q}`);
      }
      const orders = readJson(STORAGE_KEYS.ORDERS, []);
      if (!status || status === "ALL") return { orders };
      return { orders: orders.filter((o) => o.status === status) };
    },

    async updateOrderStatus(orderId, status) {
      if (!isDemoMode()) {
        return awsRequest(`/orders/${encodeURIComponent(orderId)}/status`, "PATCH", { status });
      }
      const orders = readJson(STORAGE_KEYS.ORDERS, []);
      const idx = orders.findIndex((o) => o.orderId === orderId);
      if (idx === -1) throw new Error("Order not found.");
      orders[idx].status = status;
      orders[idx].updatedAt = new Date().toISOString();
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));

      if (status === "READY") {
        pushSnsEvent(
          "Student Topic (Order Ready)",
          `Order ${orders[idx].tokenNo} is READY!`,
          `Hi ${orders[idx].userEmail}, collect your order ${orders[idx].tokenNo} at the counter.`
        );
      }
      return { order: orders[idx] };
    },

    getSnsLogs() {
      return readJson(STORAGE_KEYS.SNS, []);
    },

    clearSnsLogs() {
      localStorage.setItem(STORAGE_KEYS.SNS, JSON.stringify([]));
    }
  };
})();
