import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { cartPage, checkoutPage, confirmationPage, loginPage, PRODUCTS, productsPage, type Product } from "./pages.js";
import type { Mutation } from "./types.js";

export interface FixtureShop {
  url: string;
  setMutation: (mutation: Mutation) => void;
  close: () => Promise<void>;
}

const MAX_BODY_CHARACTERS = 4096;
const SESSION_COOKIE = "fixture_session";

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  let body = "";
  for await (const chunk of request) {
    body = `${body}${String(chunk)}`.slice(0, MAX_BODY_CHARACTERS);
  }
  return new URLSearchParams(body);
}

function sendPage(response: ServerResponse, html: string): void {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(html);
}

function redirect(response: ServerResponse, location: string, cookie?: string): void {
  response.writeHead(303, { location, ...(cookie ? { "set-cookie": cookie } : {}) }).end();
}

function createHandler(readMutation: () => Mutation) {
  const carts = new Map<string, Product[]>();

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = new URL(request.url ?? "/", "http://fixture").pathname;
    const posted = request.method === "POST";
    if (path === "/login" && posted) {
      await readForm(request);
      const session = randomUUID();
      carts.set(session, []);
      redirect(response, "/products", `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax`);
      return;
    }
    const session = new RegExp(`${SESSION_COOKIE}=([\\w-]+)`).exec(request.headers.cookie ?? "")?.[1];
    const cart = session ? carts.get(session) : undefined;
    if (path === "/login") {
      sendPage(response, loginPage());
    } else if (!cart) {
      redirect(response, "/login");
    } else if (path === "/products") {
      sendPage(response, productsPage(readMutation()));
    } else if (path === "/cart" && posted) {
      const chosen = (await readForm(request)).get("product");
      cart.push(...PRODUCTS.filter((product) => product.id === chosen));
      redirect(response, "/products");
    } else if (path === "/cart") {
      sendPage(response, cartPage(cart));
    } else if (path === "/checkout" && posted) {
      cart.length = 0;
      redirect(response, "/confirmation");
    } else if (path === "/checkout") {
      sendPage(response, checkoutPage(cart, readMutation()));
    } else if (path === "/confirmation") {
      sendPage(response, confirmationPage());
    } else {
      redirect(response, "/products");
    }
  };
}

export async function startFixtureShop(options: { mutation?: Mutation; port?: number } = {}): Promise<FixtureShop> {
  let mutation: Mutation = options.mutation ?? "none";
  const handle = createHandler(() => mutation);
  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    setMutation: (next) => {
      mutation = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
