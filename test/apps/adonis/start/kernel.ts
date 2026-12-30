import router from "@adonisjs/core/services/router";
import server from "@adonisjs/core/services/server";

server.use([() => import("@adonisjs/static/static_middleware"), () => import("@vigiejs/adonis/vigie_middleware"), () => import("#middleware/log_middleware")]);
router.use([() => import("#middleware/customer_middleware")]);
