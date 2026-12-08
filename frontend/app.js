// UI Controller for CampusBite College Canteen

(function () {
  const API = window.CanteenAPI;
  const CFG = window.CANTEEN_CONFIG;

  const state = {
    session: null,
    activeView: null,
    menuItems: [],
    selectedCategory: "All",
    searchQuery: "",
    cart: JSON.parse(localStorage.getItem("canteen_cart_v1") || "[]"),
    activeOrderId: null,
    staffFilterStatus: "PLACED",
    pollTimer: null
  };

  const CATEGORY_EMOJI = {
    Snacks: "🥟",
    Meals: "🍛",
    Beverages: "☕"
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg, type = "info", durationMs = 4000) {
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    $("toastContainer").appendChild(el);
    setTimeout(() => el.remove(), durationMs);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleString([], {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "short"
    });
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  // -------------------- Mode & Session Rendering --------------------
  function updateModeBadge() {
    const badge = $("modeBadge");
    if (API.isDemoMode()) {
      badge.textContent = "Local Demo Mode";
      badge.className = "badge badge-demo";
      $("demoQuickLogin").classList.remove("hidden");
    } else {
      badge.textContent = "AWS Live Connected";
      badge.className = "badge badge-aws";
      $("demoQuickLogin").classList.add("hidden");
    }
  }

  function renderSnsPanel() {
    const panel = $("snsLogPanel");
    if (!API.isDemoMode() || !state.session) {
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");
    const logs = API.getSnsLogs();
    const list = $("snsLogList");
    if (!logs.length) {
      list.innerHTML = `<p class="muted">No SNS alerts yet. Place an order or mark one Ready to see simulated email alerts.</p>`;
      return;
    }
    list.innerHTML = logs
      .map(
        (l) => `
        <div class="sns-entry">
          <strong>[${escapeHtml(l.timestamp)}] ${escapeHtml(l.topic)}</strong> &mdash;
          <span>${escapeHtml(l.subject)}</span>
          <div class="muted">${escapeHtml(l.message)}</div>
        </div>`
      )
      .join("");
  }

  function buildRoleNavigation(role) {
    const nav = $("roleNav");
    const tabsByRole = {
      Student: [
        { id: "viewStudentMenu", label: "Menu & Cart" },
        { id: "viewLiveOrder", label: "Live Order Status" },
        { id: "viewMyOrders", label: "My Orders" }
      ],
      Staff: [
        { id: "viewStaffDashboard", label: "Kitchen Orders Dashboard" }
      ],
      Admin: [
        { id: "viewAdminMenu", label: "Menu Manager" },
        { id: "viewAdminSales", label: "Sales Summary" },
        { id: "viewStaffDashboard", label: "Live Orders View" }
      ]
    };

    const tabs = tabsByRole[role] || tabsByRole.Student;
    nav.innerHTML = tabs
      .map(
        (t, idx) =>
          `<button class="nav-pill ${idx === 0 ? "active" : ""}" data-view="${t.id}" type="button">${t.label}</button>`
      )
      .join("");

    nav.querySelectorAll(".nav-pill").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    switchView(tabs[0].id);
  }

  function setAuthenticatedUI(session) {
    state.session = session;
    if (!session) {
      stopPolling();
      $("authSection").classList.remove("hidden");
      $("appSection").classList.add("hidden");
      $("userChip").classList.add("hidden");
      $("snsLogPanel").classList.add("hidden");
      return;
    }

    $("authSection").classList.add("hidden");
    $("appSection").classList.remove("hidden");
    $("userChip").classList.remove("hidden");
    $("userEmailLabel").textContent = session.email;
    $("userRoleBadge").textContent = session.role;
    buildRoleNavigation(session.role);
    renderSnsPanel();
  }

  function switchView(viewId) {
    stopPolling();
    state.activeView = viewId;

    document.querySelectorAll(".view").forEach((el) => el.classList.add("hidden"));
    $(viewId).classList.remove("hidden");

    $("roleNav").querySelectorAll(".nav-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewId);
    });

    if (viewId === "viewStudentMenu") {
      loadMenu();
      renderCart();
    } else if (viewId === "viewLiveOrder") {
      loadLiveOrder();
      state.pollTimer = setInterval(loadLiveOrder, CFG.POLL_INTERVAL_MS);
    } else if (viewId === "viewMyOrders") {
      loadMyOrders();
    } else if (viewId === "viewStaffDashboard") {
      loadStaffOrders();
      state.pollTimer = setInterval(loadStaffOrders, CFG.POLL_INTERVAL_MS);
    } else if (viewId === "viewAdminMenu") {
      loadAdminMenu();
    } else if (viewId === "viewAdminSales") {
      loadSalesSummary();
    }
    renderSnsPanel();
  }

  // -------------------- Student: Menu & Cart --------------------
  async function loadMenu() {
    try {
      const data = await API.getMenu("All");
      state.menuItems = data.items || [];
      renderMenuGrid();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderMenuGrid() {
    const q = state.searchQuery.toLowerCase();
    const filtered = state.menuItems.filter((item) => {
      const catMatch = state.selectedCategory === "All" || item.category === state.selectedCategory;
      const textMatch = !q || item.name.toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    const grid = $("menuGrid");
    if (!filtered.length) {
      grid.innerHTML = `<p class="muted">No dishes match this filter.</p>`;
      return;
    }

    grid.innerHTML = filtered
      .map((item) => {
        const imgHtml = item.imageUrl
          ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" />`
          : `<span>${CATEGORY_EMOJI[item.category] || "🍽️"}</span>`;
        const disabledAttr = item.isAvailable ? "" : "disabled";
        const btnLabel = item.isAvailable ? "Add to Cart" : "Sold Out";

        return `
        <article class="menu-card">
          <div class="menu-img">${imgHtml}</div>
          <div class="menu-body">
            <div class="menu-title-row">
              <h3>${escapeHtml(item.name)}</h3>
              <span class="price-tag">₹${item.price}</span>
            </div>
            <span class="badge">${escapeHtml(item.category)}</span>
            <div class="menu-actions">
              <button class="btn btn-primary btn-sm btn-block" data-add-item="${escapeHtml(item.itemId)}" ${disabledAttr} type="button">
                ${btnLabel}
              </button>
            </div>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll("[data-add-item]").forEach((btn) => {
      btn.addEventListener("click", () => addToCart(btn.dataset.addItem));
    });
  }

  function saveCart() {
    localStorage.setItem("canteen_cart_v1", JSON.stringify(state.cart));
  }

  function addToCart(itemId) {
    const item = state.menuItems.find((i) => i.itemId === itemId);
    if (!item || !item.isAvailable) return;
    const existing = state.cart.find((c) => c.itemId === itemId);
    if (existing) {
      existing.qty += 1;
    } else {
      state.cart.push({ itemId: item.itemId, name: item.name, price: Number(item.price), qty: 1 });
    }
    saveCart();
    renderCart();
    showToast(`Added ${item.name} to cart`, "success");
  }

  function updateCartQty(itemId, delta) {
    const entry = state.cart.find((c) => c.itemId === itemId);
    if (!entry) return;
    entry.qty += delta;
    if (entry.qty <= 0) {
      state.cart = state.cart.filter((c) => c.itemId !== itemId);
    }
    saveCart();
    renderCart();
  }

  function renderCart() {
    const count = state.cart.reduce((sum, i) => sum + i.qty, 0);
    const total = state.cart.reduce((sum, i) => sum + i.price * i.qty, 0);
    $("cartCountBadge").textContent = count;
    $("cartTotalLabel").textContent = `₹${total}`;
    $("placeOrderBtn").disabled = count === 0;

    const container = $("cartItems");
    if (!state.cart.length) {
      container.innerHTML = `<p class="muted">Your cart is empty. Add items from the menu.</p>`;
      return;
    }

    container.innerHTML = state.cart
      .map(
        (c) => `
        <div class="cart-row">
          <div>
            <strong>${escapeHtml(c.name)}</strong>
            <div class="muted">₹${c.price} &times; ${c.qty} = ₹${c.price * c.qty}</div>
          </div>
          <div class="qty-controls">
            <button class="qty-btn" data-qty-minus="${escapeHtml(c.itemId)}" type="button">-</button>
            <span>${c.qty}</span>
            <button class="qty-btn" data-qty-plus="${escapeHtml(c.itemId)}" type="button">+</button>
          </div>
        </div>`
      )
      .join("");

    container.querySelectorAll("[data-qty-minus]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.qtyMinus, -1));
    });
    container.querySelectorAll("[data-qty-plus]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.qtyPlus, 1));
    });
  }

  async function handlePlaceOrder() {
    if (!state.cart.length) return;
    $("placeOrderBtn").disabled = true;
    try {
      const payloadItems = state.cart.map((c) => ({ itemId: c.itemId, qty: c.qty }));
      const paymentMode = $("paymentModeSelect").value;
      const { order, readyEmail } = await API.placeOrder(payloadItems, paymentMode);

      state.cart = [];
      saveCart();
      renderCart();
      state.activeOrderId = order.orderId;
      showToast(`Order placed! Token ${order.tokenNo}`, "success");
      if (readyEmail === "pending_confirmation") {
        showToast(
          "To get an email when your order is ready, open the 'AWS Notification - Subscription Confirmation' email and click Confirm subscription.",
          "info",
          12000
        );
      }
      switchView("viewLiveOrder");
    } catch (err) {
      showToast(err.message, "error");
      $("placeOrderBtn").disabled = false;
    }
  }

  // -------------------- Student: Live Order & History --------------------
  async function loadLiveOrder() {
    try {
      if (!state.activeOrderId) {
        const { orders } = await API.getMyOrders();
        if (orders && orders.length) {
          state.activeOrderId = orders[0].orderId;
        } else {
          $("trackerToken").textContent = "—";
          $("trackerStatusBadge").textContent = "NO ACTIVE ORDER";
          $("trackerStatusBadge").className = "status-badge";
          $("trackerDetails").innerHTML = `<p class="muted">Place an order from the Menu tab to track its live status here.</p>`;
          return;
        }
      }
      const { order } = await API.getOrder(state.activeOrderId);
      renderOrderTracker(order);
      renderSnsPanel();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderOrderTracker(order) {
    $("trackerToken").textContent = order.tokenNo;
    $("trackerStatusBadge").textContent = order.status;
    $("trackerStatusBadge").className = `status-badge status-${order.status}`;

    const steps = ["PLACED", "PREPARING", "READY", "COMPLETED"];
    const currIdx = steps.indexOf(order.status);
    $("statusStepper")
      .querySelectorAll(".step")
      .forEach((el, idx) => {
        el.classList.remove("done", "current");
        if (currIdx === -1) return;
        if (idx < currIdx) el.classList.add("done");
        if (idx === currIdx) el.classList.add("current");
      });

    const itemsHtml = order.items
      .map((i) => `<li>${escapeHtml(i.name)} &times; ${i.qty} — ₹${i.price * i.qty}</li>`)
      .join("");

    $("trackerDetails").innerHTML = `
      <p><strong>Order ID:</strong> ${escapeHtml(order.orderId)}</p>
      <p><strong>Payment:</strong> ${escapeHtml(order.paymentMode)} &middot; <strong>Total:</strong> ₹${order.totalAmount}</p>
      <ul class="order-items-list">${itemsHtml}</ul>
      <p class="muted">Last updated: ${formatTime(order.updatedAt)}</p>
    `;
  }

  async function loadMyOrders() {
    try {
      const { orders } = await API.getMyOrders();
      const wrap = $("myOrdersList");
      if (!orders.length) {
        wrap.innerHTML = `<p class="muted">You haven't placed any orders yet.</p>`;
        return;
      }
      wrap.innerHTML = orders
        .map((o) => {
          const items = o.items.map((i) => `<li>${escapeHtml(i.name)} &times; ${i.qty}</li>`).join("");
          return `
          <div class="card order-card">
            <div class="order-card-top">
              <span class="token-pill">${escapeHtml(o.tokenNo)}</span>
              <span class="status-badge status-${o.status}">${o.status}</span>
            </div>
            <ul class="order-items-list">${items}</ul>
            <div><strong>Total: ₹${o.totalAmount}</strong> &middot; <span class="muted">${formatTime(o.createdAt)}</span></div>
            <div class="order-card-actions">
              <button class="btn btn-outline btn-sm" data-track-order="${escapeHtml(o.orderId)}" type="button">Track Live</button>
            </div>
          </div>`;
        })
        .join("");

      wrap.querySelectorAll("[data-track-order]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeOrderId = btn.dataset.trackOrder;
          switchView("viewLiveOrder");
        });
      });
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // -------------------- Staff Dashboard --------------------
  async function loadStaffOrders() {
    try {
      const { orders } = await API.listOrders(state.staffFilterStatus);
      const grid = $("staffOrdersGrid");
      if (!orders.length) {
        grid.innerHTML = `<p class="muted">No orders with status '${state.staffFilterStatus}'.</p>`;
        return;
      }

      const isStaff = state.session && state.session.groups.includes("Staff");

      grid.innerHTML = orders
        .map((o) => {
          const items = o.items.map((i) => `<li>${escapeHtml(i.name)} &times; ${i.qty}</li>`).join("");
          let actions = "";
          if (isStaff) {
            if (o.status === "PLACED") {
              actions = `
                <button class="btn btn-primary btn-sm" data-status-id="${o.orderId}" data-next="PREPARING" type="button">Start Preparing</button>
                <button class="btn btn-danger btn-sm" data-status-id="${o.orderId}" data-next="CANCELLED" type="button">Cancel</button>`;
            } else if (o.status === "PREPARING") {
              actions = `
                <button class="btn btn-success btn-sm" data-status-id="${o.orderId}" data-next="READY" type="button">Mark Ready (Notify)</button>
                <button class="btn btn-danger btn-sm" data-status-id="${o.orderId}" data-next="CANCELLED" type="button">Cancel</button>`;
            } else if (o.status === "READY") {
              actions = `
                <button class="btn btn-outline btn-sm" data-status-id="${o.orderId}" data-next="COMPLETED" type="button">Mark Completed</button>`;
            }
          }

          return `
          <div class="card order-card">
            <div class="order-card-top">
              <span class="token-pill">${escapeHtml(o.tokenNo)}</span>
              <span class="status-badge status-${o.status}">${o.status}</span>
            </div>
            <div class="muted">${escapeHtml(o.userEmail || o.userId)} &middot; ${formatTime(o.createdAt)}</div>
            <ul class="order-items-list">${items}</ul>
            <div><strong>₹${o.totalAmount}</strong> &middot; <span class="muted">${escapeHtml(o.paymentMode)}</span></div>
            <div class="order-card-actions">${actions}</div>
          </div>`;
        })
        .join("");

      grid.querySelectorAll("[data-status-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await API.updateOrderStatus(btn.dataset.statusId, btn.dataset.next);
            showToast(`Order updated to ${btn.dataset.next}`, "success");
            loadStaffOrders();
            renderSnsPanel();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // -------------------- Admin: Menu Manager & Sales --------------------
  async function loadAdminMenu() {
    try {
      const { items } = await API.getMenu("All");
      state.menuItems = items;
      const wrap = $("adminMenuTableWrap");
      if (!items.length) {
        wrap.innerHTML = `<p class="muted">No menu items yet.</p>`;
        return;
      }
      wrap.innerHTML = `
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th>Price</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (i) => `
              <tr>
                <td><strong>${escapeHtml(i.name)}</strong></td>
                <td>${escapeHtml(i.category)}</td>
                <td>₹${i.price}</td>
                <td>${i.isAvailable ? "Available" : "Sold Out"}</td>
                <td>
                  <button class="btn btn-outline btn-sm" data-edit-item="${escapeHtml(i.itemId)}" type="button">Edit</button>
                  <button class="btn btn-danger btn-sm" data-del-item="${escapeHtml(i.itemId)}" type="button">Delete</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>`;

      wrap.querySelectorAll("[data-edit-item]").forEach((btn) => {
        btn.addEventListener("click", () => startEditItem(btn.dataset.editItem));
      });
      wrap.querySelectorAll("[data-del-item]").forEach((btn) => {
        btn.addEventListener("click", () => handleDeleteItem(btn.dataset.delItem));
      });
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function startEditItem(itemId) {
    const item = state.menuItems.find((i) => i.itemId === itemId);
    if (!item) return;
    $("editItemId").value = item.itemId;
    $("itemNameInput").value = item.name;
    $("itemCategoryInput").value = item.category;
    $("itemPriceInput").value = item.price;
    $("itemAvailableInput").checked = Boolean(item.isAvailable);
    $("itemImageUrlInput").value = item.imageUrl || "";
    $("adminFormTitle").textContent = `Edit: ${item.name}`;
    $("cancelEditBtn").classList.remove("hidden");
  }

  function resetAdminForm() {
    $("adminMenuForm").reset();
    $("editItemId").value = "";
    $("itemAvailableInput").checked = true;
    $("adminFormTitle").textContent = "Add Menu Item";
    $("cancelEditBtn").classList.add("hidden");
  }

  async function handleAdminFormSubmit(e) {
    e.preventDefault();
    try {
      let imageUrl = $("itemImageUrlInput").value.trim();
      const file = $("itemImageFile").files[0];
      if (file) {
        showToast("Uploading image via S3 presigned URL...", "info");
        imageUrl = await API.uploadFoodImage(file);
      }

      const payload = {
        name: $("itemNameInput").value.trim(),
        category: $("itemCategoryInput").value,
        price: Number($("itemPriceInput").value),
        isAvailable: $("itemAvailableInput").checked,
        imageUrl
      };

      const editId = $("editItemId").value;
      if (editId) {
        await API.updateMenuItem(editId, payload);
        showToast("Menu item updated!", "success");
      } else {
        await API.createMenuItem(payload);
        showToast("Menu item added!", "success");
      }
      resetAdminForm();
      loadAdminMenu();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleDeleteItem(itemId) {
    try {
      await API.deleteMenuItem(itemId);
      showToast("Menu item deleted", "success");
      loadAdminMenu();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function loadSalesSummary() {
    try {
      const { orders } = await API.listOrders("ALL");
      const validOrders = orders.filter((o) => o.status !== "CANCELLED");
      const totalRevenue = validOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
      const completedCount = orders.filter((o) => o.status === "COMPLETED").length;
      const activeCount = orders.filter((o) => ["PLACED", "PREPARING", "READY"].includes(o.status)).length;

      $("salesMetrics").innerHTML = `
        <div class="metric-card"><span class="muted">Total Orders</span><div class="metric-value">${orders.length}</div></div>
        <div class="metric-card"><span class="muted">Total Revenue</span><div class="metric-value">₹${totalRevenue}</div></div>
        <div class="metric-card"><span class="muted">Active Queue</span><div class="metric-value">${activeCount}</div></div>
        <div class="metric-card"><span class="muted">Completed</span><div class="metric-value">${completedCount}</div></div>
      `;

      const wrap = $("salesOrdersTableWrap");
      if (!orders.length) {
        wrap.innerHTML = `<p class="muted">No orders recorded yet.</p>`;
        return;
      }
      wrap.innerHTML = `
        <table>
          <thead>
            <tr>
              <th>Token</th>
              <th>Student</th>
              <th>Items</th>
              <th>Total</th>
              <th>Status</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            ${orders
              .map(
                (o) => `
              <tr>
                <td><strong>${escapeHtml(o.tokenNo)}</strong></td>
                <td>${escapeHtml(o.userEmail || o.userId)}</td>
                <td>${o.items.map((i) => `${escapeHtml(i.name)} x${i.qty}`).join(", ")}</td>
                <td>₹${o.totalAmount}</td>
                <td><span class="status-badge status-${o.status}">${o.status}</span></td>
                <td>${formatTime(o.createdAt)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>`;
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // -------------------- Event Wiring --------------------
  function bindEvents() {
    // Auth tab switching
    document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.authTab;
        document.querySelectorAll("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        $("loginForm").classList.toggle("hidden", target !== "login");
        $("signupForm").classList.toggle("hidden", target !== "signup");
        $("confirmForm").classList.toggle("hidden", target !== "confirm");
        $("newPasswordForm").classList.add("hidden");
      });
    });

    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const session = await API.signIn($("loginEmail").value.trim(), $("loginPassword").value);
        showToast(`Welcome, ${session.email}!`, "success");
        setAuthenticatedUI(session);
      } catch (err) {
        if (err.code === "NEW_PASSWORD_REQUIRED") {
          $("loginForm").classList.add("hidden");
          $("newPasswordForm").classList.remove("hidden");
          $("newPassword").focus();
          showToast(err.message, "info");
          return;
        }
        showToast(err.message, "error");
      }
    });

    $("newPasswordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pwd = $("newPassword").value;
      if (pwd !== $("newPasswordConfirm").value) {
        showToast("Passwords do not match.", "error");
        return;
      }
      try {
        const session = await API.completeNewPassword(pwd);
        $("newPasswordForm").reset();
        $("newPasswordForm").classList.add("hidden");
        $("loginForm").classList.remove("hidden");
        showToast(`Password set. Welcome, ${session.email}!`, "success");
        setAuthenticatedUI(session);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    $("signupForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const email = $("signupEmail").value.trim();
        const res = await API.signUp($("signupName").value.trim(), email, $("signupPassword").value);
        if (res.demoAutoConfirmed) {
          showToast("Demo account created! You can log in now.", "success");
          document.querySelector('[data-auth-tab="login"]').click();
        } else {
          showToast("Verification code sent to your email!", "success");
          $("confirmEmail").value = email;
          document.querySelector('[data-auth-tab="confirm"]').click();
        }
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    $("confirmForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await API.confirmSignUp($("confirmEmail").value.trim(), $("confirmCode").value.trim());
        showToast("Email verified! You can now log in.", "success");
        document.querySelector('[data-auth-tab="login"]').click();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.querySelectorAll("[data-demo-role]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const session = await API.demoLoginAs(btn.dataset.demoRole);
        showToast(`Entered Demo Mode as ${session.role}`, "success");
        setAuthenticatedUI(session);
      });
    });

    $("logoutBtn").addEventListener("click", () => {
      API.signOut();
      setAuthenticatedUI(null);
    });

    // Category filter & search
    $("categoryFilters").querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $("categoryFilters").querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.selectedCategory = pill.dataset.category;
        renderMenuGrid();
      });
    });
    $("menuSearch").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderMenuGrid();
    });

    $("placeOrderBtn").addEventListener("click", handlePlaceOrder);
    $("refreshMyOrdersBtn").addEventListener("click", loadMyOrders);
    $("refreshStaffBtn").addEventListener("click", loadStaffOrders);
    $("refreshAdminMenuBtn").addEventListener("click", loadAdminMenu);
    $("refreshSalesBtn").addEventListener("click", loadSalesSummary);
    $("adminMenuForm").addEventListener("submit", handleAdminFormSubmit);
    $("cancelEditBtn").addEventListener("click", resetAdminForm);

    $("staffStatusFilters").querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $("staffStatusFilters").querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.staffFilterStatus = pill.dataset.staffStatus;
        loadStaffOrders();
      });
    });

    $("clearSnsBtn").addEventListener("click", () => {
      API.clearSnsLogs();
      renderSnsPanel();
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    updateModeBadge();
    bindEvents();
    const session = await API.restoreSession();
    setAuthenticatedUI(session);
  });
})();
