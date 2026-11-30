class ShopMatePanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this.page = "home";
    this.products = [];
    this.shops = [];
    this.priorities = [];
    this.learning = {};
    this.selectedProduct = null;
    this.shoppingItems = [];
    this.loadingShopping = false;
    this.message = "";
    this.searchQuery = "";
    this.suggestionDefaults = null;
    this.theme = localStorage.getItem("shopmate_theme") || "auto";
    this.lastSensorSignature = null;
  }

  set hass(hass) {
    this._hass = hass;

    const sensor = hass?.states["sensor.shopmate_products"];

    const signature = JSON.stringify({
      state: sensor?.state,
      attributes: sensor?.attributes || {}
    });

    if (signature === this.lastSensorSignature) return;

    this.lastSensorSignature = signature;
    this.loadSensorData();
    this.render();
  }

  get hass() {
    return this._hass;
  }

  loadSensorData() {
    const sensor = this._hass?.states["sensor.shopmate_products"];
    const a = sensor?.attributes || {};

    this.products = (a.products || []).map(p => ({
      ...p,
      options: p.options || p.pack_options || [],
      icon: this.getIcon(p.category)
    }));

    this.shops = a.shop_modes || a.shops || [];
    this.priorities = a.purchase_priorities || [];
    this.learning = a.learning || {};

    if (!this.selectedProduct && this.products.length) {
      this.selectedProduct = this.products[0];
    } else if (this.selectedProduct) {
      this.selectedProduct =
        this.products.find(p => p.id === this.selectedProduct.id) ||
        this.products[0] ||
        null;
    }
  }

  getIcon(category) {
    const icons = {
      meat: "🥩",
      dairy: "🥛",
      vegetables: "🥦",
      fruit: "🍎",
      bakery: "🍞",
      household: "🧹"
    };

    return icons[category] || "🛒";
  }

  escape(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  normalize(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/,/g, ".")
      .replace(/\blitres?\b|\blitry\b|\blitra\b|\blitr\b/g, "l")
      .replace(/\s+/g, " ")
      .trim();
  }

  getLearning(product) {
    if (!product) return null;

    return this.learning[product.id] || null;
  }

  getSuggestedVariant(product, learning) {
    if (!learning?.favorite_variant) return "";

    const favorite = this.normalize(learning.favorite_variant);

    let match = product.options.find(option =>
      this.normalize(option.name) === favorite
    );

    if (match) return match.name;

    // Match equivalent volume variants, e.g. 2 litry and 2 litres.
    const favoriteNumber = favorite.match(/[\d.]+/);

    if (favoriteNumber) {
      match = product.options.find(option => {
        const optionName = this.normalize(option.name);
        const optionNumber = optionName.match(/[\d.]+/);

        return optionNumber &&
          optionNumber[0] === favoriteNumber[0];
      });
    }

    // Match egg pack sizes, e.g. 6 sztuk and 6 eggs.
    if (!match && product.id === "eggs" && favoriteNumber) {
      match = product.options.find(option =>
        this.normalize(option.name).match(/[\d.]+/)?.[0] ===
        favoriteNumber[0]
      );
    }

    return match?.name || "";
  }

  getSuggestion(product) {
    const learning = this.getLearning(product);

    if (!learning || !learning.records) return null;

    const variant = this.getSuggestedVariant(product, learning);

    return {
      variant,
      shop: learning.favorite_shop || "",
      quantity: 1,
      priority: learning.last_purchase?.priority || "Immediate",
      records: learning.records
    };
  }

  async addProduct(product = this.selectedProduct, suggestion = null) {
    if (!product) return;

    const variant = suggestion
      ? suggestion.variant
      : this.shadowRoot.querySelector("#variant")?.value || "";

    const quantity = suggestion
      ? suggestion.quantity
      : Number(this.shadowRoot.querySelector("#quantity")?.value || 1);

    const shop = suggestion
      ? suggestion.shop
      : this.shadowRoot.querySelector("#shop")?.value || "";

    const priority = suggestion
      ? suggestion.priority
      : this.shadowRoot.querySelector("#priority")?.value || "";

    try {
      await this.hass.callService("shopmate", "add_to_list", {
        product_name: product.id,
        variant,
        quantity,
        shop,
        priority
      });

      this.message = "Product added successfully!";
      this.suggestionDefaults = null;

      await this.loadShopping();

    } catch (error) {
      console.error("ShopMate:", error);

      this.message =
        "Could not add product. Check Home Assistant logs.";

      this.render();
    }
  }

  async loadShopping() {
    if (!this.hass || this.loadingShopping) return;

    this.loadingShopping = true;

    try {
      const result = await this.hass.callWS({
        type: "todo/item/list",
        entity_id: "todo.shopping_list"
      });

      this.shoppingItems = result.items || [];

    } catch (error) {
      console.error("ShopMate shopping list:", error);
      this.shoppingItems = [];

    } finally {
      this.loadingShopping = false;
      this.render();
    }
  }

  navigate(page) {
    this.page = page;

    if (page === "shopping") {
      this.loadShopping();
    } else {
      this.render();
    }
  }

  setTheme(theme) {
    this.theme = theme;
    localStorage.setItem("shopmate_theme", theme);
    this.render();
  }

  renderSuggestion(product) {
    const suggestion = this.getSuggestion(product);

    if (!suggestion) return "";

    const variant = suggestion.variant || "Default variant";
    const shop = suggestion.shop || "Any Shop";

    return `
      <div class="suggestion">
        <div class="suggestion-heading">
          <span>💡</span>
          <strong>Your usual choice</strong>
        </div>

        <div class="suggestion-product">
          <span class="suggestion-icon">${product.icon}</span>

          <div class="suggestion-details">
            <strong>${this.escape(product.name)}</strong>
            <span>
              ${this.escape(variant)} ·
              ${this.escape(shop)}
            </span>
            <small>
              Based on ${suggestion.records} shopping records
            </small>
          </div>
        </div>

        <div class="suggestion-actions">
          <button
            class="suggestion-add"
            data-suggestion-add="${this.escape(product.id)}"
          >
            + Add to list
          </button>

          <button
            class="suggestion-change"
            data-suggestion-change="${this.escape(product.id)}"
          >
            Change
          </button>
        </div>
      </div>
    `;
  }

  renderSearch() {
    return `
      <div class="search-box">
        <label for="product-search">What do you want to buy?</label>

        <input
          id="product-search"
          type="search"
          placeholder="Search products, e.g. Milk..."
          value="${this.escape(this.searchQuery)}"
          autocomplete="off"
        />

        <div id="search-results"></div>
      </div>
    `;
  }

  renderSearchResults() {
    const container = this.shadowRoot.querySelector("#search-results");
    if (!container) return;

    const query = this.normalize(this.searchQuery);

    if (!query) {
      container.innerHTML = "";
      return;
    }

    const matches = this.products.filter(product => {
      const name = this.normalize(product.name);
      const original = this.normalize(product.original_name);
      const aliases = (product.aliases || [])
        .map(alias => this.normalize(alias));

      return name.includes(query) ||
        original.includes(query) ||
        aliases.some(alias => alias.includes(query));
    });

    if (!matches.length) {
      container.innerHTML = `
        <div class="search-empty">
          No matching products found.
        </div>
      `;
      return;
    }

    container.innerHTML = matches.map(product => `
      <div class="search-result">
        <button
          class="search-product"
          data-search-product="${this.escape(product.id)}"
        >
          <span>${product.icon}</span>
          <strong>${this.escape(product.name)}</strong>
        </button>

        ${this.renderSuggestion(product)}
      </div>
    `).join("");

    this.attachSuggestionListeners();
  }

  renderHome(attributes) {
    return `
      <h1>Shopping assistant</h1>

      <p class="subtitle">
        Everything your family needs, in one place.
      </p>

      <div class="stats">
        <div class="stat">
          <span>History records</span>
          <strong>${attributes.history_count ?? 0}</strong>
        </div>

        <div class="stat">
          <span>Completed purchases</span>
          <strong>${attributes.purchase_count ?? 0}</strong>
        </div>

        <div class="stat">
          <span>Products</span>
          <strong>${this.products.length}</strong>
        </div>
      </div>

      <h2>Add products</h2>

      ${this.renderSearch()}

      <h2>Product catalogue</h2>

      ${this.renderProductGrid()}

      ${this.renderAddForm()}
    `;
  }

  renderProductGrid() {
    if (!this.products.length) {
      return `
        <div class="card">
          No products found in ShopMate catalog.
        </div>
      `;
    }

    return `
      <div class="products">
        ${this.products.map(p => `
          <button
            class="product ${
              this.selectedProduct?.id === p.id ? "selected" : ""
            }"
            data-product="${this.escape(p.id)}"
          >
            <span class="icon">${p.icon}</span>
            <strong>${this.escape(p.name)}</strong>
            <small>${(p.options || []).length} options</small>
          </button>
        `).join("")}
      </div>
    `;
  }

  renderAddForm() {
    if (!this.selectedProduct) return "";

    const product = this.selectedProduct;
    const options = product.options || [];
    const suggestion = this.getSuggestion(product);

    const defaults = this.suggestionDefaults ||
      (suggestion ? {
        variant: suggestion.variant,
        shop: suggestion.shop,
        quantity: suggestion.quantity,
        priority: suggestion.priority
      } : {});

    return `
      <div class="card form">
        <h2>${this.escape(product.name)}</h2>

        ${this.renderSuggestion(product)}

        <div class="form-grid">
          <div>
            <label>Product variant</label>

            <select id="variant">
              <option value="">Default</option>

              ${options.map(o => `
                <option
                  value="${this.escape(o.name)}"
                  ${defaults.variant === o.name ? "selected" : ""}
                >
                  ${this.escape(o.name)}
                </option>
              `).join("")}
            </select>
          </div>

          <div>
            <label>Quantity</label>

            <input
              id="quantity"
              type="number"
              min="1"
              max="100"
              value="${defaults.quantity || 1}"
            >
          </div>

          <div>
            <label>Shop</label>

            <select id="shop">
              ${this.shops.map(s => {
                const value = typeof s === "string" ? s : s.id;
                const name = typeof s === "string" ? s : s.name;

                return `
                  <option
                    value="${this.escape(value)}"
                    ${defaults.shop === value ? "selected" : ""}
                  >
                    ${this.escape(name)}
                  </option>
                `;
              }).join("")}
            </select>
          </div>

          <div>
            <label>Priority</label>

            <select id="priority">
              ${this.priorities.map(p => {
                const value = typeof p === "string" ? p : p.id;
                const name = typeof p === "string" ? p : p.name;

                return `
                  <option
                    value="${this.escape(value)}"
                    ${defaults.priority === value ? "selected" : ""}
                  >
                    ${this.escape(name)}
                  </option>
                `;
              }).join("")}
            </select>
          </div>
        </div>

        <button class="add" id="add">
          + Add to Shopping List
        </button>

        ${this.message ? `
          <p class="message">${this.escape(this.message)}</p>
        ` : ""}
      </div>
    `;
  }

  renderShopping() {
    return `
      <div class="page-heading">
        <div>
          <h1>Shopping list</h1>
          <p class="subtitle">
            Your family's shopping list.
          </p>
        </div>

        <button class="secondary" id="refresh">
          ↻ Refresh
        </button>
      </div>

      ${this.loadingShopping ? `
        <div class="card">Loading shopping list...</div>
      ` : this.shoppingItems.length ? `
        <div class="shopping-list">
          ${this.shoppingItems.map(item => `
            <div class="shopping-item">
              <div>
                <strong>${this.escape(item.summary)}</strong>
                <small>${this.escape(item.status || "")}</small>
              </div>
            </div>
          `).join("")}
        </div>
      ` : `
        <div class="card empty">
          <span>🛒</span>
          <h2>Your shopping list is empty</h2>
          <p>Add products from the Home screen.</p>
        </div>
      `}
    `;
  }

  renderProducts() {
    return `
      <h1>Products</h1>

      <p class="subtitle">
        Your ShopMate product catalog.
      </p>

      ${this.renderSearch()}
      ${this.renderProductGrid()}
      ${this.selectedProduct ? this.renderAddForm() : ""}
    `;
  }

  renderStores() {
    return `
      <h1>Stores</h1>

      <p class="subtitle">
        Stores available in your ShopMate configuration.
      </p>

      <div class="store-grid">
        ${this.shops.map(s => {
          const name = typeof s === "string" ? s : s.name;

          return `
            <div class="card store">
              <span>🏪</span>
              <strong>${this.escape(name)}</strong>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  renderSettings() {
    const sensor = this.hass.states["sensor.shopmate_products"];
    const language = sensor?.attributes?.language || "auto";

    return `
      <h1>Settings</h1>

      <p class="subtitle">
        Personalise your ShopMate experience.
      </p>

      <div class="card settings">
        <h2>Appearance</h2>

        <label>Theme</label>

        <select id="theme">
          <option value="auto" ${this.theme === "auto" ? "selected" : ""}>
            Home Assistant theme
          </option>

          <option value="light" ${this.theme === "light" ? "selected" : ""}>
            Light
          </option>

          <option value="dark" ${this.theme === "dark" ? "selected" : ""}>
            Dark
          </option>
        </select>

        <h2>Language</h2>

        <p>
          Current ShopMate language:
          <strong>${this.escape(language)}</strong>
        </p>

        <p class="note">
          Language is currently managed through
          ShopMate integration options.
        </p>
      </div>

      <div class="card settings">
        <h2>About ShopMate</h2>
        <p>Family shopping assistant for Home Assistant.</p>
        <p>Version 1.0.0</p>
      </div>
    `;
  }

  attachSuggestionListeners() {
    this.shadowRoot.querySelectorAll("[data-suggestion-add]")
      .forEach(button => {
        button.addEventListener("click", () => {
          const product = this.products.find(
            p => p.id === button.dataset.suggestionAdd
          );

          if (product) {
            this.addProduct(product, this.getSuggestion(product));
          }
        });
      });

    this.shadowRoot.querySelectorAll("[data-suggestion-change]")
      .forEach(button => {
        button.addEventListener("click", () => {
          const product = this.products.find(
            p => p.id === button.dataset.suggestionChange
          );

          if (!product) return;

          this.selectedProduct = product;
          this.suggestionDefaults = this.getSuggestion(product);
          this.message = "";
          this.render(false);
        });
      });

    this.shadowRoot.querySelectorAll("[data-search-product]")
      .forEach(button => {
        button.addEventListener("click", () => {
          const product = this.products.find(
            p => p.id === button.dataset.searchProduct
          );

          if (!product) return;

          this.selectedProduct = product;
          this.suggestionDefaults = this.getSuggestion(product);
          this.render(false);
        });
      });
  }

  render(preserveForm = true) {
    if (!this.hass) return;

    const previousValues = {};

    if (preserveForm) {
      ["variant", "quantity", "shop", "priority"].forEach(id => {
        const element = this.shadowRoot.querySelector("#" + id);

        if (element) previousValues[id] = element.value;
      });
    }

    const sensor = this.hass.states["sensor.shopmate_products"];
    const attributes = sensor?.attributes || {};

    const pages = {
      home: this.renderHome(attributes),
      shopping: this.renderShopping(),
      products: this.renderProducts(),
      stores: this.renderStores(),
      settings: this.renderSettings()
    };

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          min-height: 100vh;
          color: var(--primary-text-color);
          background: var(--primary-background-color);
          font-family: Arial, sans-serif;
        }

        * { box-sizing: border-box; }

        .app {
          max-width: 1400px;
          margin: auto;
          padding: 28px;
        }

        header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 30px;
        }

        .logo {
          font-size: 28px;
          font-weight: 800;
          letter-spacing: -1px;
        }

        .logo span { color: #35a878; }

        .status {
          background: var(--card-background-color);
          padding: 10px 16px;
          border-radius: 30px;
          font-size: 13px;
        }

        .layout {
          display: grid;
          grid-template-columns: 220px minmax(0, 1fr);
          gap: 25px;
        }

        nav {
          background: var(--card-background-color);
          border-radius: 18px;
          padding: 15px;
          height: fit-content;
          position: sticky;
          top: 20px;
        }

        nav button {
          display: block;
          width: 100%;
          border: 0;
          padding: 14px;
          margin-bottom: 5px;
          border-radius: 10px;
          background: transparent;
          color: var(--primary-text-color);
          text-align: left;
          font-size: 15px;
          cursor: pointer;
        }

        nav button.active,
        nav button:hover {
          background: rgba(53,168,120,.15);
          color: #35a878;
        }

        h1 { font-size: 30px; margin: 0 0 8px; }
        h2 { font-size: 20px; margin-top: 0; }

        .subtitle {
          color: var(--secondary-text-color);
          margin-bottom: 25px;
        }

        .stats {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 15px;
          margin-bottom: 30px;
        }

        .stat, .card {
          background: var(--card-background-color);
          border-radius: 17px;
          padding: 20px;
        }

        .stat span {
          color: var(--secondary-text-color);
          font-size: 13px;
        }

        .stat strong {
          display: block;
          font-size: 28px;
          margin-top: 8px;
        }

        .search-box {
          background: var(--card-background-color);
          padding: 20px;
          border-radius: 17px;
          margin-bottom: 25px;
        }

        .search-box input {
          width: 100%;
          padding: 15px;
          border-radius: 11px;
          border: 1px solid var(--divider-color);
          background: var(--primary-background-color);
          color: var(--primary-text-color);
          font-size: 16px;
        }

        .search-result {
          padding-top: 15px;
          margin-top: 15px;
          border-top: 1px solid var(--divider-color);
        }

        .search-product {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
          padding: 10px;
          border: 0;
          background: transparent;
          color: var(--primary-text-color);
          font-size: 16px;
          text-align: left;
          cursor: pointer;
        }

        .search-product span { font-size: 25px; }

        .search-empty {
          padding: 15px 0;
          color: var(--secondary-text-color);
        }

        .suggestion {
          background: rgba(53,168,120,.08);
          border: 1px solid rgba(53,168,120,.35);
          border-radius: 14px;
          padding: 15px;
          margin: 12px 0;
        }

        .suggestion-heading {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #35a878;
          font-size: 14px;
          margin-bottom: 12px;
        }

        .suggestion-product {
          display: flex;
          align-items: center;
          gap: 13px;
        }

        .suggestion-icon { font-size: 32px; }

        .suggestion-details strong,
        .suggestion-details span,
        .suggestion-details small {
          display: block;
        }

        .suggestion-details span {
          margin-top: 4px;
          font-size: 14px;
        }

        .suggestion-details small {
          margin-top: 5px;
          color: var(--secondary-text-color);
        }

        .suggestion-actions {
          display: flex;
          gap: 10px;
          margin-top: 15px;
        }

        .suggestion-actions button {
          padding: 11px 16px;
          border-radius: 9px;
          cursor: pointer;
          font-weight: 600;
        }

        .suggestion-add {
          flex: 1;
          background: #35a878;
          color: white;
          border: 0;
        }

        .suggestion-change {
          background: var(--card-background-color);
          color: var(--primary-text-color);
          border: 1px solid var(--divider-color);
        }

        .products {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 15px;
          margin-bottom: 22px;
        }

        .product {
          background: var(--card-background-color);
          border: 1px solid var(--divider-color);
          border-radius: 17px;
          padding: 20px;
          text-align: left;
          color: var(--primary-text-color);
          cursor: pointer;
          transition: .2s;
        }

        .product:hover {
          border-color: #35a878;
          transform: translateY(-2px);
        }

        .product.selected { border: 2px solid #35a878; }

        .product .icon {
          display: block;
          font-size: 35px;
          margin-bottom: 12px;
        }

        .product strong, .product small { display: block; }

        .product small {
          margin-top: 7px;
          color: var(--secondary-text-color);
        }

        .form { margin-top: 20px; }

        .form-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 16px;
        }

        label {
          display: block;
          font-size: 13px;
          margin-bottom: 7px;
          color: var(--secondary-text-color);
        }

        select, input:not([type="search"]) {
          width: 100%;
          padding: 13px;
          border-radius: 10px;
          border: 1px solid var(--divider-color);
          background: var(--primary-background-color);
          color: var(--primary-text-color);
          font-size: 15px;
        }

        .add {
          margin-top: 20px;
          width: 100%;
          padding: 15px;
          border: 0;
          border-radius: 12px;
          background: #35a878;
          color: white;
          font-size: 16px;
          font-weight: bold;
          cursor: pointer;
        }

        .secondary {
          padding: 12px 18px;
          border: 1px solid var(--divider-color);
          border-radius: 10px;
          background: var(--card-background-color);
          color: var(--primary-text-color);
          cursor: pointer;
        }

        .message { color: #35a878; }

        .page-heading {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 20px;
        }

        .shopping-list, .store-grid {
          display: grid;
          gap: 12px;
        }

        .shopping-item {
          padding: 18px;
          border-radius: 14px;
          background: var(--card-background-color);
          border: 1px solid var(--divider-color);
        }

        .shopping-item strong, .shopping-item small { display: block; }

        .shopping-item small {
          margin-top: 7px;
          color: var(--secondary-text-color);
        }

        .empty { text-align: center; padding: 50px 20px; }
        .empty span, .store span { font-size: 35px; }

        .store-grid { grid-template-columns: repeat(3, 1fr); }

        .store {
          display: flex;
          align-items: center;
          gap: 15px;
        }

        .settings { margin-bottom: 18px; max-width: 650px; }

        .settings h2:not(:first-child) { margin-top: 25px; }

        .note {
          color: var(--secondary-text-color);
          font-size: 13px;
        }

        :host([data-theme="dark"]) { color-scheme: dark; }
        :host([data-theme="light"]) { color-scheme: light; }

        @media(max-width: 800px) {
          .app { padding: 15px; }
          .layout { grid-template-columns: 1fr; }

          nav {
            display: flex;
            overflow-x: auto;
            position: static;
            gap: 5px;
          }

          nav button {
            min-width: max-content;
            margin: 0;
          }

          .stats { grid-template-columns: 1fr; }
          .products { grid-template-columns: repeat(2, 1fr); }
          .store-grid { grid-template-columns: repeat(2, 1fr); }
        }

        @media(max-width: 480px) {
          .products, .form-grid, .store-grid {
            grid-template-columns: 1fr;
          }

          .page-heading {
            align-items: flex-start;
            gap: 10px;
          }
        }
      </style>

      <div class="app">
        <header>
          <div class="logo">Shop<span>Mate</span></div>
          <div class="status">● ShopMate active</div>
        </header>

        <div class="layout">
          <nav>
            ${Object.entries({
              home: "🏠 Home",
              shopping: "🛒 Shopping",
              products: "📦 Products",
              stores: "🏪 Stores",
              settings: "⚙️ Settings"
            }).map(([page, label]) => `
              <button
                data-page="${page}"
                class="${this.page === page ? "active" : ""}"
              >
                ${label}
              </button>
            `).join("")}
          </nav>

          <main>
            ${pages[this.page] || pages.home}
          </main>
        </div>
      </div>
    `;

    this.shadowRoot.host.dataset.theme =
      this.theme === "auto" ? "" : this.theme;

    Object.entries(previousValues).forEach(([id, value]) => {
      const element = this.shadowRoot.querySelector("#" + id);

      if (!element) return;

      const exists = element.tagName !== "SELECT" ||
        [...element.options].some(option => option.value === value);

      if (exists) element.value = value;
    });

    this.shadowRoot.querySelectorAll("[data-page]").forEach(button => {
      button.addEventListener("click", () => {
        this.navigate(button.dataset.page);
      });
    });

    this.shadowRoot.querySelectorAll("[data-product]").forEach(button => {
      button.addEventListener("click", () => {
        this.selectedProduct = this.products.find(
          p => p.id === button.dataset.product
        );

        this.suggestionDefaults = this.getSuggestion(this.selectedProduct);
        this.message = "";
        this.render(false);
      });
    });

    const addButton = this.shadowRoot.querySelector("#add");

    if (addButton) {
      addButton.addEventListener("click", () => this.addProduct());
    }

    const refreshButton = this.shadowRoot.querySelector("#refresh");

    if (refreshButton) {
      refreshButton.addEventListener("click", () => this.loadShopping());
    }

    const themeSelect = this.shadowRoot.querySelector("#theme");

    if (themeSelect) {
      themeSelect.addEventListener("change", event => {
        this.setTheme(event.target.value);
      });
    }

    const searchInput = this.shadowRoot.querySelector("#product-search");

    if (searchInput) {
      searchInput.addEventListener("input", event => {
        this.searchQuery = event.target.value;
        this.renderSearchResults();
      });
    }

    this.attachSuggestionListeners();
  }
}

if (!customElements.get("shopmate-panel")) {
  customElements.define("shopmate-panel", ShopMatePanel);
}