/**
 * The /kit page shows hover, press and focus side by side, which a pointer cannot do.
 * This copies every kit rule that uses one of those states to `[data-shown="hover"]` and so on, so what is shown is the shipped rule.
 */
const STATES = [
  [/:hover(?![\w-])/g, '[data-shown="hover"]'],
  [/:active(?![\w-])/g, '[data-shown="pressed"]'],
  [/:focus(-visible)?(?![\w-])/g, '[data-shown="focus"]'],
] as const;

export function forceStates() {
  const copy = new CSSStyleSheet();
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode;
    if (!(owner instanceof HTMLStyleElement) || !owner.dataset.viteDevId?.includes("/web/src/kit/")) continue;
    for (const rule of sheet.cssRules) {
      const text = STATES.reduce((css, [state, shown]) => css.replace(state, shown), rule.cssText);
      if (text !== rule.cssText) copy.insertRule(text, copy.cssRules.length);
    }
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, copy];
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== copy);
  };
}
