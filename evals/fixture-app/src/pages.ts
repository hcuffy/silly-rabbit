import type { Mutation } from "./types.js";

export interface Product {
  id: string;
  name: string;
  priceCents: number;
}

export const PRODUCTS: readonly Product[] = [
  { id: "mug", name: "Blue mug", priceCents: 900 },
  { id: "notebook", name: "Grid notebook", priceCents: 450 },
  { id: "lamp", name: "Desk lamp", priceCents: 2400 },
];

function formatPrice(cents: number): string {
  return `${(cents / 100).toFixed(2)} EUR`;
}

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} - Fixture Shop</title></head><body>
<nav aria-label="Shop"><a href="/products">Products</a> <a href="/cart">Cart</a></nav>
<main><h1>${title}</h1>
${body}
</main></body></html>`;
}

export function loginPage(): string {
  return layout(
    "Sign in",
    `<form method="post" action="/login">
<label>Email <input type="email" name="email" required></label>
<label>Password <input type="password" name="password" required></label>
<button>Sign in</button></form>`,
  );
}

export function productsPage(mutation: Mutation): string {
  const products = mutation === "reordered-data" ? PRODUCTS.toReversed() : PRODUCTS;
  const addLabel = mutation === "renamed-button" ? "Add to basket" : "Add to cart";
  const items = products.map(
    (product) => `<li>${product.name}, ${formatPrice(product.priceCents)}
<form method="post" action="/cart"><input type="hidden" name="product" value="${product.id}"><button>${addLabel}</button></form></li>`,
  );
  return layout("Products", `<ul aria-label="Products">${items.join("")}</ul>`);
}

function orderList(cart: readonly Product[]): string {
  const total = cart.reduce((sum, product) => sum + product.priceCents, 0);
  const items = cart.map((product) => `<li>${product.name}, ${formatPrice(product.priceCents)}</li>`);
  return `<ul aria-label="Order">${items.join("")}</ul><p>Total ${formatPrice(total)}</p>`;
}

export function cartPage(cart: readonly Product[]): string {
  const body = cart.length === 0 ? "<p>Your cart is empty.</p>" : `${orderList(cart)}<a href="/checkout">Checkout</a>`;
  return layout("Cart", body);
}

export function checkoutPage(cart: readonly Product[], mutation: Mutation): string {
  const button = `<form method="post" action="/checkout"><button>Place order</button></form>`;
  if (mutation === "removed-target") {
    return layout("Checkout", orderList(cart));
  }
  return layout("Checkout", mutation === "moved-button" ? `${button}${orderList(cart)}` : `${orderList(cart)}${button}`);
}

export function confirmationPage(): string {
  return layout("Order confirmed", "<p>Thank you for your order.</p>");
}
