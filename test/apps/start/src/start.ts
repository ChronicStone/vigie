import { createMiddleware, createStart } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { customer } from "./events";

const signedIn = createMiddleware().server(({ next }) => {
  customer.set({ customerId: getCookie("customer") });
  return next();
});

export const startInstance = createStart(() => ({ requestMiddleware: [signedIn] }));
