import "@vigiejs/nestjs/register";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookies from "cookie-parser";
import { AppModule } from "./app.module.js";

const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.enableShutdownHooks();
app.use(cookies());
app.useStaticAssets("public");
await app.listen(process.env.PORT!);
