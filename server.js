const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");

app.use(express.static(path.join(__dirname, "public")));

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") {
      return String(obj[k]).trim();
    }
  }
  return "";
}

// Busca la primera lista de agencias dentro del JSON, esté donde esté.
function findArray(payload, depth = 0) {
  if (Array.isArray(payload)) {
    return payload.length && typeof payload[0] === "object" ? payload : [];
  }
  if (payload && typeof payload === "object" && depth < 4) {
    for (const value of Object.values(payload)) {
      const found = findArray(value, depth + 1);
      if (found.length) return found;
    }
  }
  return [];
}

// Convierte cualquier formato de agencia al formato que usa el formulario.
function toStandard(a, fallbackDepartment) {
  const zona = pick(a, ["zona", "zone", "ter_zona"]);
  const distrito = pick(a, ["distrito", "district", "distrito_nombre"]);
  const nombre =
    pick(a, ["nombre", "name", "agencia", "agency", "ter_nombre", "lugar_over"]) ||
    [zona, distrito].filter(Boolean).join(" - ");
  return {
    id: pick(a, ["id", "id_agencia", "agencia_id", "ter_id"]),
    nombre,
    departamento:
      pick(a, ["departamento", "departamento_nombre", "department", "dpto"]) || fallbackDepartment,
    provincia: pick(a, ["provincia", "province", "provincia_nombre"]),
    distrito,
    direccion: pick(a, ["direccion", "dirección", "address"]),
    referencia: pick(a, ["referencia", "reference"]),
    zona,
    horario: pick(a, ["horario", "schedule", "hours"]),
    telefono: pick(a, ["telefono", "teléfono", "phone", "celular"]),
    codigo: pick(a, ["codigo", "code", "codigo_agencia", "ter_abrebiatura"])
  };
}

let agencies = [];
const loadReport = [];

function loadCatalog() {
  agencies = [];
  loadReport.length = 0;
  if (!fs.existsSync(DATA_DIR)) {
    console.error("No existe la carpeta data/. Sube data/agencias.json.");
    return;
  }
  const seen = new Set();
  for (const file of fs.readdirSync(DATA_DIR).filter((f) => f.toLowerCase().endsWith(".json"))) {
    try {
      const raw = fs.readFileSync(path.join(DATA_DIR, file), "utf8").replace(/^\uFEFF/, "");
      const items = findArray(JSON.parse(raw));
      // Si la agencia no trae departamento, se usa el nombre del archivo (ej. junin.json).
      const fallbackDepartment = path.basename(file, ".json").replace(/[-_]/g, " ").toUpperCase();
      let added = 0;
      for (const item of items) {
        const a = toStandard(item, fallbackDepartment);
        const key = [a.id, normalize(a.nombre), normalize(a.direccion), normalize(a.departamento)].join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        agencies.push(a);
        added++;
      }
      loadReport.push({ file, leidas: items.length, agregadas: added });
    } catch (error) {
      loadReport.push({ file, error: error.message });
      console.error(`Error leyendo ${file}:`, error.message);
    }
  }
  console.log(`Catálogo HEROX cargado: ${agencies.length} agencias.`);
}

loadCatalog();

function searchHandler(req, res) {
  const department = String(req.query.department || req.query.departamento || "").trim();
  const query = String(req.query.q || "").trim();
  const perPage = Math.min(parseInt(req.query.per_page, 10) || 100, 500);

  if (!department) {
    return res.status(400).json({ error: "Selecciona un departamento." });
  }
  if (!agencies.length) {
    return res.status(503).json({ error: "El catálogo de agencias no está cargado. Revisa la carpeta data/." });
  }

  const wantedDepartment = normalize(department);
  const words = normalize(query).split(/\s+/).filter(Boolean);

  const filtered = agencies.filter((a) => {
    if (normalize(a.departamento) !== wantedDepartment) return false;
    if (!words.length) return true;
    const text = normalize(
      [a.nombre, a.zona, a.provincia, a.distrito, a.direccion, a.referencia, a.codigo].join(" ")
    );
    return words.every((w) => text.includes(w));
  });

  res.set("Cache-Control", "no-store");
  return res.json({ data: filtered.slice(0, perPage), total: filtered.length });
}

app.get("/api/agencies", searchHandler);
app.get("/api/agencias", searchHandler);

app.get("/health", (_req, res) => {
  const porDepartamento = {};
  for (const a of agencies) {
    const d = a.departamento || "SIN DEPARTAMENTO";
    porDepartamento[d] = (porDepartamento[d] || 0) + 1;
  }
  res.json({
    ok: true,
    agenciesLoaded: agencies.length,
    porDepartamento,
    archivos: loadReport,
    ejemplo: agencies[0] || null
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`HEROX server listening on port ${PORT}`);
});
