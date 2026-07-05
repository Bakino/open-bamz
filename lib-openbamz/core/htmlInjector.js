const BAMZ_BODY_STYLE = "opacity: 0;";

function buildRuntimeScript({ pluginLibs, loggedIn }) {
  const libLoaders = pluginLibs
    .map(
      ({ name, lib }) =>
        `  window.BAMZ_PLUGINS[${JSON.stringify(name)}] = await import(${JSON.stringify(
          `/${name}/${lib}`,
        )});`,
    )
    .join("\n");

  return `<script id="bamz-app" type="module">
  window.LOGGED_BAMZ_USER = ${loggedIn ? "true" : "false"};
  window.bamzWaitLoaded = function () {
    if (window.BAMZ_LOADED) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject("bamz not loaded"), 5000);
      window.addEventListener("openbamz.plugin.loaded", () => { clearTimeout(t); resolve(); });
    });
  };
  window.bamzGetPlugin = async function (name) {
    await window.bamzWaitLoaded();
    return window.BAMZ_PLUGINS[name];
  };
  window.document.body.style.transition = "opacity 1s";
  window.BAMZ_PLUGINS = {};
${libLoaders}
  window.document.body.style.opacity = 1;
  window.BAMZ_LOADED = true;
  window.dispatchEvent(new CustomEvent("openbamz.plugin.loaded"));
</script>`;
}

export async function injectBamz(src, { pluginLibs = [], loggedIn = false } = {}) {
  const lower = src.toLowerCase();
  const indexBody = lower.indexOf("<body");
  if (indexBody === -1) {
    return src;
  }
  let out = src;
  let indexEndBody = out.toLowerCase().indexOf(">", indexBody);
  // injecter le style opacity:0 transitoire sur la balise body
  out = out.substring(0, indexEndBody) + ` style="${BAMZ_BODY_STYLE}"` + out.substring(indexEndBody);
  // recalculer la fin de <body ...> après ajout du style
  indexEndBody = out.toLowerCase().indexOf(">", indexBody);
  const script = buildRuntimeScript({ pluginLibs, loggedIn });
  out = out.substring(0, indexEndBody + 1) + script + out.substring(indexEndBody + 1);
  return out;
}

export function htmlInjectorMiddleware(getState) {
  return function (req, res, next) {
    if (req.method !== "GET") return next();
    const url = req.originalUrl.replace(/\?.*$/, "");
    if (!(url.endsWith(".html") || url.endsWith("/"))) return next();

    const originalSend = res.send.bind(res);
    res.send = (body) => {
      const contentType = res.getHeader("Content-Type") || "";
      if (typeof body === "string" && String(contentType).includes("text/html")) {
        return injectBamz(body, getState()).then((html) => originalSend(html));
      }
      return originalSend(body);
    };
    next();
  };
}
