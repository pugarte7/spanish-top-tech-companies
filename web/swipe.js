// Same renderer as the chat, without a host bridge. Opening a new batch
// starts a fresh document so selections never follow a shared link.
window.addEventListener("hashchange", () => location.reload());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
render();

async function loadBatch() {
  const key = location.hash.slice(1);
  view.innerHTML = `<p class="empty">${t("Cargando ofertas…","Loading jobs…")}</p>`;
  const post = { method:"POST", credentials:"omit", referrerPolicy:"no-referrer", redirect:"error" };
  try {
    // The bare page is a live preview. Never substitute it for an expired batch.
    const res = key ? await fetch("/api/swipe", { ...post, body:key }) : await fetch("/mcp", {
      ...post, headers:{ "Content-Type":"application/json", Accept:"application/json, text/event-stream" },
      body:JSON.stringify({ jsonrpc:"2.0", id:1, method:"tools/call", params:{
        name:"find_jobs", arguments:{ compact:true, sort_by:"newest", limit:20 },
        _meta:{ "io.modelcontextprotocol/clientCapabilities":{ extensions:{
          "io.modelcontextprotocol/ui":{ mimeTypes:["text/html;profile=mcp-app"] }
        } } }
      } })
    });
    if (key && [400,410].includes(res.status)) {
      view.textContent = t("El enlace ha caducado o está incompleto. Pide otra tanda de ofertas en el chat.",
        "This link has expired or is incomplete. Ask for a new batch of jobs in chat.");
      return;
    }
    if (!res.ok) throw new Error();
    const data = await res.json();
    const result = key ? data : data.result;
    if (!Array.isArray(result?.structuredContent?.companies)) throw new Error();
    present(result);
  } catch {
    view.innerHTML = `<p class="empty">${t("No se han podido cargar las ofertas.","Could not load jobs.")}</p>
      <button id="retry">${t("Reintentar","Try again")}</button>`;
    view.querySelector("#retry").onclick = loadBatch;
  }
}
loadBatch();
