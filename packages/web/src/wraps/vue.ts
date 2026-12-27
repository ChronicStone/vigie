import { page } from "../page/here.ts";

type Handler = ((error: unknown, instance: unknown, info: string) => void) & { __nuxt_default?: boolean };
type App = { mount: (...args: unknown[]) => unknown; config: { errorHandler?: Handler } };
type Create = (...args: unknown[]) => App;
const DEV = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);

/** In production Vue says a number: only those of a component. */
const DURING = ["setup", "render", "watcher", "watcher", "watcher", "event handler", "event handler"];

const nameOf = (instance: unknown) => {
  const { __name, name } = (instance as { $options?: { __name?: string; name?: string } } | null)?.$options ?? {};
  return __name ?? name;
};

/** Vue keeps what a component throws to itself, and only writes it to the console. */
function listen({ config }: App) {
  const own = config.errorHandler;
  // Nuxt takes its own away once the app is there, and tells its hooks. Vue throws while one develops, and still should.
  if (own ? own.__nuxt_default : DEV) return;
  config.errorHandler = (error, instance, info) => {
    page()?.broke(error, "caught", { "error.component": nameOf(instance), "error.during": DURING[Number(info.split("#runtime-")[1])] ?? info });
    if (own) return own(error, instance, info);
    console.error(error);
  };
}

export const create =
  (real: Create, fromServer: boolean): Create =>
  (...args) => {
    const app = real(...args);
    const { mount } = app;
    app.mount = (...where) => {
      listen(app);
      const over = fromServer ? page()?.hydrating() : undefined;
      try {
        return mount(...where);
      } finally {
        over?.();
      }
    };
    return app;
  };
