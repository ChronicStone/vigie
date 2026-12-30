// The package as an app gets it, in the strictest settings that an app may have: what each server gives fits what we take.
import { createServer } from "node:http";
import { createSecureServer } from "node:http2";
import { createServer as createServerWithKey } from "node:https";
import express from "express";
import fastify from "fastify";
import { Hono } from "hono";
import "@vigiejs/sdk";
import "@vigiejs/sdk/adapter";
import "@vigiejs/sdk/bullmq";
import { vigieHono } from "@vigiejs/sdk/hono";
import { relay, relayReleases, type RelayOptions } from "@vigiejs/sdk/relay";
import "@vigiejs/sdk/worker";

const url = process.env.VIGIE_URL;
const rules = { url, key: "vb_page", origins: ["https://shop.example"], services: ["shop-web"], proxies: 1 };
export const left: RelayOptions = { url, proxies: undefined, ip: undefined, services: undefined, origins: undefined };

const handle = relay.node(rules);
createServer(handle);
createServerWithKey(handle);
createServer((request, response) => void (request.url?.startsWith("/vigie") ? handle(request, response) : response.end()));
createSecureServer((request, response) => void handle(request, response));

const inExpress = express();
inExpress.use("/vigie", handle);
inExpress.use("/vigie", relay.node({ ...rules, ip: ({ headers, socket }) => String(headers["cf-connecting-ip"] ?? socket?.remoteAddress) }));
inExpress.post("/vigie-releases/*path", relayReleases.node({ url, proxies: 1 }));

const inFastify = fastify();
void inFastify.register(async (own) => {
  own.removeAllContentTypeParsers();
  own.addContentTypeParser("*", (_request, _body, done) => done(null));
  own.all("/vigie/*", async (request, reply) => {
    reply.hijack();
    await handle(request.raw, reply.raw);
  });
});

const inHono = new Hono();
const answer = relay({ ...rules, ip: (request) => request.headers.get("cf-connecting-ip") });
inHono.use(vigieHono());
inHono.on(["POST", "OPTIONS"], "/vigie/*", (context) => answer(context.req.raw));
