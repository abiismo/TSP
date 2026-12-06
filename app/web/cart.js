"use strict";

(() => {
  const dialog = document.querySelector("#cart-dialog");
  const openButton = document.querySelector("#open-cart");
  const closeButton = document.querySelector("#close-cart");
  const rows = document.querySelector("#cart-items");
  const count = document.querySelector("#cart-count");
  const itemCount = document.querySelector("#cart-item-count");
  const totalLabel = document.querySelector("#cart-total");
  const checkout = document.querySelector("#checkout-button");
  const message = document.querySelector("#cart-message");
  const loginButton = document.querySelector("#open-login");
  const money = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
  const storageKey = "tsp-cart-v1";
  const cart = new Map();
  const products = new Map();
  let authenticated = false;
  let csrfToken = "";
  let checkingOut = false;

  function loadSavedCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (!Array.isArray(saved)) return;
      for (const item of saved) {
        if (item && typeof item.id === "string" && Number.isInteger(item.quantity)
            && item.quantity > 0 && item.quantity <= 99) cart.set(item.id, item.quantity);
      }
    } catch {
      localStorage.removeItem(storageKey);
    }
  }

  function persistCart() {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...cart].map(([id, quantity]) => ({ id, quantity }))));
    } catch {
      setCartMessage("El carrito está disponible en esta sesión, pero el navegador no pudo guardarlo.");
    }
  }

  function setCartMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function availableQuantity(id) {
    return products.get(id)?.stock ?? 99;
  }

  function cartTotal() {
    let total = 0;
    for (const [id, quantity] of cart) {
      const product = products.get(id);
      if (product) total += Number(product.price) * quantity;
    }
    return total;
  }

  function updateCount() {
    const quantity = [...cart.values()].reduce((sum, value) => sum + value, 0);
    count.textContent = String(quantity);
    openButton.setAttribute("aria-label", `Abrir carrito, ${quantity} ${quantity === 1 ? "artículo" : "artículos"}`);
  }

  function renderCart() {
    rows.replaceChildren();
    updateCount();
    const quantityTotal = [...cart.values()].reduce((sum, value) => sum + value, 0);
    itemCount.textContent = `${quantityTotal} ${quantityTotal === 1 ? "artículo" : "artículos"}`;
    totalLabel.textContent = money.format(cartTotal());

    if (cart.size === 0) {
      const empty = make("div", "cart-empty");
      empty.append(make("span", "cart-empty-mark", "✧"), make("h3", "", "Tu próxima esencia te espera"),
        make("p", "", "Agrega perfumes desde la colección y aquí verás tu resumen."));
      rows.append(empty);
    } else {
      for (const [id, quantity] of cart) {
        const product = products.get(id);
        if (!product) {
          const waiting = make("p", "cart-waiting", "Cargando los artículos del carrito…");
          rows.append(waiting);
          continue;
        }
        const line = make("article", "cart-line");
        const image = make("img", "cart-product-image");
        image.src = product.image_url || "/static/perfume.svg";
        image.alt = "";
        const details = make("div", "cart-product-details");
        details.append(make("p", "cart-brand", product.brand), make("h3", "", product.name),
          make("p", "cart-unit-price", `${money.format(product.price)} · ${product.presentation_ml} ml`));
        const controls = make("div", "cart-line-controls");
        const quantityControl = make("div", "quantity-control");
        const minus = make("button", "quantity-button", "−");
        minus.type = "button";
        minus.setAttribute("aria-label", `Quitar una unidad de ${product.name}`);
        minus.addEventListener("click", () => changeQuantity(id, quantity - 1));
        const quantityValue = make("span", "quantity-value", String(quantity));
        const plus = make("button", "quantity-button", "+");
        plus.type = "button";
        plus.disabled = quantity >= Math.min(99, product.stock);
        plus.setAttribute("aria-label", `Agregar una unidad de ${product.name}`);
        plus.addEventListener("click", () => changeQuantity(id, quantity + 1));
        quantityControl.append(minus, quantityValue, plus);
        const remove = make("button", "remove-item", "Quitar");
        remove.type = "button";
        remove.addEventListener("click", () => changeQuantity(id, 0));
        controls.append(quantityControl, remove);
        const subtotal = make("strong", "cart-subtotal", money.format(Number(product.price) * quantity));
        const availability = make("p", "cart-availability", product.stock > 0 ? `${product.stock} disponibles` : "Agotado");
        if (quantity > product.stock) availability.textContent = `Solo quedan ${product.stock}`;
        line.append(image, details, controls, subtotal, availability);
        rows.append(line);
      }
    }
    checkout.disabled = checkingOut || cart.size === 0;
    checkout.textContent = checkingOut ? "Registrando compra…" : authenticated ? "Confirmar compra" : "Inicia sesión para comprar";
  }

  function changeQuantity(id, quantity) {
    const max = availableQuantity(id);
    if (quantity <= 0) cart.delete(id);
    else if (quantity <= Math.min(99, max)) cart.set(id, quantity);
    else setCartMessage(`Solo hay ${max} unidades disponibles.`);
    persistCart();
    renderCart();
  }

  function addProduct(product) {
    if (!product || typeof product.id !== "string") return;
    const current = products.get(product.id) || product;
    if (current.stock < 1) {
      setCartMessage(`${current.name} está agotado.`);
      return;
    }
    const currentQuantity = cart.get(current.id) || 0;
    if (currentQuantity >= Math.min(99, current.stock)) {
      setCartMessage(`Ya tienes todas las unidades disponibles de ${current.name} en el carrito.`);
      return;
    }
    products.set(current.id, current);
    cart.set(current.id, currentQuantity + 1);
    setCartMessage("");
    persistCart();
    renderCart();
  }

  function syncStock() {
    let adjusted = false;
    for (const [id, quantity] of cart) {
      const product = products.get(id);
      if (!product) continue;
      if (product.stock <= 0) {
        cart.delete(id);
        adjusted = true;
      } else if (quantity > product.stock) {
        cart.set(id, product.stock);
        adjusted = true;
      }
    }
    if (adjusted) {
      persistCart();
    }
  }

  async function completePurchase() {
    if (cart.size === 0 || checkingOut) return;
    if (!authenticated) {
      dialog.close();
      loginButton.click();
      return;
    }
    checkingOut = true;
    setCartMessage("");
    renderCart();
    try {
      const response = await fetch("/api/purchases", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ items: [...cart].map(([id, quantity]) => ({ id, quantity })) }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          authenticated = false;
          csrfToken = "";
          renderCart();
          throw new Error("Tu sesión terminó. Inicia sesión para confirmar la compra.");
        }
        throw new Error(result.error || "No pudimos registrar tu compra.");
      }
      cart.clear();
      persistCart();
      renderCart();
      dialog.close();
      document.dispatchEvent(new Event("catalog:refresh"));
    } catch (error) {
      setCartMessage(error.name === "TypeError" ? "No pudimos conectar. Revisa tu conexión e inténtalo de nuevo." : error.message);
    } finally {
      checkingOut = false;
      renderCart();
    }
  }

  document.addEventListener("catalog:loaded", event => {
    for (const product of event.detail || []) products.set(product.id, product);
    syncStock();
    renderCart();
  });
  document.addEventListener("cart:add", event => addProduct(event.detail));
  document.addEventListener("auth:session", event => {
    authenticated = event.detail.authenticated;
    csrfToken = event.detail.csrfToken;
    renderCart();
  });
  openButton.addEventListener("click", () => {
    setCartMessage("");
    renderCart();
    dialog.showModal();
  });
  closeButton.addEventListener("click", () => dialog.close());
  checkout.addEventListener("click", completePurchase);
  loadSavedCart();
  renderCart();
})();
