import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const storage = path.resolve(root, process.env.BRIEFINGS_DIR || "data/briefings");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const maxBodySize = 64 * 1024;
const staticPages = new Set(["/index.html", "/styles.css", "/form.js"]);
const mediaTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const textAnswers = ["companyName", "phone", "instagram"];
const singleAnswers = {
  hasBranch: ["Sim", "Não"],
  companyAge: ["Vou abrir minha empresa", "Menos de 01 ano", "De 1 a 3 anos", "Mais de 3 anos"],
  teamSize: ["Somente Eu", "De 1 a 5 colaboradores", "Mais de 5 colaboradores"],
  hasPartner: ["Sim", "Não"],
  customerType: ["Pessoa física", "Pessoa jurídica", "Pessoa física e pessoa jurídica"],
  monthlyRevenue: ["Até R$ 30.000", "De R$ 30.001 a R$ 50.000", "De R$ 50.001 a R$ 100.000", "Acima de R$ 100.000"],
};
const multipleAnswers = {
  inventoryPractices: [
    "Não utilizo sistema para controle e gestão de estoque.",
    "Não registro ou acompanho dados como quantidade, custo e valor de venda dos produtos em estoque.",
    "Não organizo os produtos em categorias ou grupos dentro do estoque.",
    "Não tenho um processo claro para localização e organização física dos produtos no estoque.",
    "Outros",
  ],
  financePractices: [
    "Misturo as finanças da empresa com as finanças pessoais (sem contas separadas).",
    "Não acompanho ou analiso regularmente as taxas cobradas pelas operadoras de cartão.",
    "Não realizo conciliação bancária (comparação entre extrato e controle financeiro).",
    "Não realizo análise mensal de resultados (lucro, prejuízo, entradas e saídas).",
    "Não acompanho o fluxo de caixa (contas a pagar e a receber).",
    "Não aplico critérios técnicos ou estratégicos para definir o preço dos meus produtos.",
  ],
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function validate(payload) {
  const { id, answers, consent } = payload ?? {};
  if (typeof id !== "string" || !uuidPattern.test(id) || consent !== true) return null;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return null;

  const validated = {};
  for (const name of textAnswers) {
    const value = typeof answers[name] === "string" ? answers[name].trim() : "";
    if (!value) return null;
    validated[name] = value;
  }

  for (const [name, choices] of Object.entries(singleAnswers)) {
    if (!choices.includes(answers[name])) return null;
    validated[name] = answers[name];
  }

  for (const [name, choices] of Object.entries(multipleAnswers)) {
    const selected = answers[name];
    if (!Array.isArray(selected) || selected.length < 1 || selected.length > choices.length) return null;
    const ordered = choices.filter((choice) => selected.includes(choice));
    if (ordered.length !== selected.length) return null;
    validated[name] = ordered;
  }

  return { id, schemaVersion: 2, answers: validated, consent };
}

async function persist(briefing) {
  const filename = path.join(storage, `${briefing.id}.json`);
  const temporary = path.join(storage, `.${randomUUID()}.tmp`);
  const record = { ...briefing, submittedAt: new Date().toISOString() };

  await mkdir(storage, { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    // Link publishes the complete file atomically and preserves an already accepted submission.
    await link(temporary, filename);
    return 201;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const existing = JSON.parse(await readFile(filename, "utf8"));
    delete existing.submittedAt;
    return JSON.stringify(existing) === JSON.stringify(briefing) ? 200 : 409;
  } finally {
    await rm(temporary, { force: true });
  }
}

async function receiveBriefing(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    sendJson(response, 405, { error: "Método não permitido." });
    return;
  }

  const contentType = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    sendJson(response, 415, { error: "Use o formato JSON." });
    return;
  }

  if (Number(request.headers["content-length"]) > maxBodySize) {
    request.resume();
    sendJson(response, 413, { error: "O briefing excede o tamanho permitido." });
    return;
  }

  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= maxBodySize) chunks.push(chunk);
  }
  if (size > maxBodySize) {
    sendJson(response, 413, { error: "O briefing excede o tamanho permitido." });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    sendJson(response, 400, { error: "O briefing deve conter JSON válido." });
    return;
  }

  const briefing = validate(payload);
  if (!briefing) {
    sendJson(response, 422, { error: "Revise os campos do briefing." });
    return;
  }

  const status = await persist(briefing);
  if (status === 409) {
    sendJson(response, status, { error: "O identificador já está associado a outro briefing." });
    return;
  }
  sendJson(response, status, { id: briefing.id });
}

async function serveStatic(request, response, pathname) {
  const route = pathname === "/" ? "/index.html" : pathname;
  const isAsset = /^\/assets(?:\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*)+$/i.test(route);
  const contentType = mediaTypes[path.extname(route).toLowerCase()];
  if ((!staticPages.has(route) && !isAsset) || !contentType) {
    sendJson(response, 404, { error: "Página indisponível." });
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    sendJson(response, 405, { error: "Método não permitido." });
    return;
  }

  let content;
  try {
    const filename = await realpath(path.join(root, route));
    if (isAsset) {
      const assetDirectory = await realpath(path.join(root, "assets"));
      if (!filename.startsWith(`${assetDirectory}${path.sep}`)) {
        sendJson(response, 404, { error: "Página indisponível." });
        return;
      }
    }
    content = await readFile(filename);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "EISDIR" && error.code !== "ENOTDIR") throw error;
    sendJson(response, 404, { error: "Página indisponível." });
    return;
  }

  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": content.byteLength,
    "Cache-Control": "no-cache",
  });
  response.end(request.method === "HEAD" ? undefined : content);
}

createServer({ requestTimeout: 30_000 }, async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    sendJson(response, 400, { error: "Endereço inválido." });
    return;
  }

  try {
    if (pathname === "/api/briefings") {
      await receiveBriefing(request, response);
    } else {
      await serveStatic(request, response, pathname);
    }
  } catch (error) {
    console.error(`Falha no servidor (${error.code || error.name}).`);
    if (!response.headersSent) sendJson(response, 500, { error: "O servidor não pôde atender ao pedido." });
  }
}).listen(port, host, function () {
  const address = host.includes(":") ? `[${host}]` : host;
  console.log(`Consultoria Figueiredo disponível em http://${address}:${this.address().port}/`);
});
