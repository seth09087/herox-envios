
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const AGENCIES_URL = "https://api.shalom-api.lat/public/agencies";

app.use(express.static(path.join(__dirname, "public")));

let agenciesCache = [];
let lastSuccessfulUpdate = null;
let refreshInProgress = null;

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

function extractAgencies(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.data)) return payload.data;
  if (payload && Array.isArray(payload.items)) return payload.items;
  if (payload && Array.isArray(payload.agencies)) return payload.agencies;
  return [];
}

async function refreshCatalog() {
  if (refreshInProgress) return refreshInProgress;

  refreshInProgress = (async () => {
    try {
      const response = await fetch(AGENCIES_URL, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(25000)
      });

      if (!response.ok) {
        throw new Error(`El catálogo respondió HTTP ${response.status}`);
      }

      const payload = await response.json();
      const agencies = extractAgencies(payload);

      if (!agencies.length) {
        throw new Error("El catálogo respondió sin agencias.");
      }

      agenciesCache = agencies;
      lastSuccessfulUpdate = new Date().toISOString();

      console.log(`Catálogo HEROX actualizado: ${agenciesCache.length} agencias.`);
      return true;
    } catch (error) {
      console.error("No se pudo actualizar el catálogo:", error.message);
      return false;
    } finally {
      refreshInProgress = null;
    }
  })();

  return refreshInProgress;
}

refreshCatalog();
setInterval(refreshCatalog, 3 * 60 * 60 * 1000);

app.get("/api/agencies", async (req, res) => {
  const department = String(req.query.department || "").trim();
  const query = String(req.query.q || "").trim();

  if (!department) {
    return res.status(400).json({
      error: "Selecciona un departamento."
    });
  }

  if (!agenciesCache.length) {
    await refreshCatalog();
  }

  if (!agenciesCache.length) {
    return res.status(503).json({
      error: "El catálogo de agencias no está disponible temporalmente. Inténtalo nuevamente."
    });
  }

  const wantedDepartment = normalize(department);
  const wantedQuery = normalize(query);

  const filtered = agenciesCache.filter((agency) => {
    const agencyDepartment = normalize(
      agency.departamento || agency.departamento_nombre
    );

    if (agencyDepartment !== wantedDepartment) return false;
    if (!wantedQuery) return true;

    const searchableText = [
      agency.nombre,
      agency.lugar_over,
      agency.zona,
      agency.ter_zona,
      agency.provincia,
      agency.direccion,
      agency.referencia,
      agency.ter_abrebiatura
    ].map(normalize).join(" ");

    return searchableText.includes(wantedQuery);
  });

  res.set("Cache-Control", "no-store");

  return res.json({
    data: filtered,
    total: filtered.length,
    updatedAt: lastSuccessfulUpdate
  });
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    agenciesLoaded: agenciesCache.length,
    catalogUpdatedAt: lastSuccessfulUpdate
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`HEROX server listening on port ${PORT}`);
});
