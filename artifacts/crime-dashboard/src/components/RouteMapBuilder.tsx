import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  MapContainer, TileLayer, Marker, Polyline, Popup, useMapEvents, useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Blockade } from "@workspace/api-client-react";
import { useRoadConditions } from "@/hooks/useRoadConditions";
import { useInviasClosures } from "@/hooks/useInviasClosures";

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl:       "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl:     "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const E = {
  bg: "#070c15", panel: "#0c1220", border: "rgba(255,255,255,0.07)",
  cyan: "#00d4ff", amber: "#f59e0b", red: "#ef4444", emerald: "#10b981",
  orange: "#f97316", textDim: "rgba(255,255,255,0.45)", violet: "#8b5cf6",
};

/* ─── Risk data ─── */
const NIGHT_RISK: Record<string, number> = {
  "Bogotá D.C.": 55, "Cundinamarca": 70, "Boyacá": 65, "Antioquia": 72,
  "Caldas": 60, "Risaralda": 58, "Quindío": 55, "Valle del Cauca": 68,
  "Cauca": 75, "Nariño": 78, "Tolima": 72, "Huila": 68, "Meta": 80,
  "Casanare": 75, "Arauca": 82, "Santander": 65, "Norte de Santander": 70,
  "Bolívar": 62, "Atlántico": 50, "Córdoba": 65, "Sucre": 60, "Cesar": 68,
  "Magdalena": 65, "La Guajira": 60, "Chocó": 75, "Caquetá": 80,
  "Putumayo": 82, "Guaviare": 78, "Vichada": 70, "Guainía": 65,
  "Vaupés": 70, "Amazonas": 60,
};
const ARMED: Record<string, { level: number; groups: string[] }> = {
  "Bogotá D.C.": { level: 0, groups: [] }, "Cundinamarca": { level: 1, groups: ["Disidencias FARC"] },
  "Boyacá": { level: 1, groups: ["ELN"] }, "Antioquia": { level: 2, groups: ["Clan del Golfo", "Disidencias FARC"] },
  "Caldas": { level: 1, groups: ["Disidencias FARC"] }, "Risaralda": { level: 1, groups: ["Disidencias FARC"] },
  "Quindío": { level: 0, groups: [] }, "Valle del Cauca": { level: 2, groups: ["Disidencias FARC", "Clan del Golfo"] },
  "Cauca": { level: 3, groups: ["Estado Mayor Central", "ELN"] }, "Nariño": { level: 3, groups: ["Estado Mayor Central", "ELN"] },
  "Tolima": { level: 2, groups: ["Disidencias FARC"] }, "Huila": { level: 2, groups: ["Disidencias FARC"] },
  "Meta": { level: 2, groups: ["Estado Mayor Central"] }, "Casanare": { level: 2, groups: ["Disidencias FARC"] },
  "Arauca": { level: 3, groups: ["ELN", "Disidencias FARC"] }, "Santander": { level: 1, groups: ["ELN"] },
  "Norte de Santander": { level: 2, groups: ["ELN", "Clan del Golfo"] }, "Bolívar": { level: 2, groups: ["Clan del Golfo", "ELN"] },
  "Atlántico": { level: 1, groups: ["Clan del Golfo"] }, "Córdoba": { level: 3, groups: ["Clan del Golfo"] },
  "Sucre": { level: 2, groups: ["Clan del Golfo"] }, "Cesar": { level: 2, groups: ["Clan del Golfo", "ELN"] },
  "Magdalena": { level: 2, groups: ["Clan del Golfo"] }, "La Guajira": { level: 1, groups: ["Clan del Golfo"] },
  "Chocó": { level: 3, groups: ["Clan del Golfo", "ELN"] }, "Caquetá": { level: 3, groups: ["Estado Mayor Central"] },
  "Putumayo": { level: 3, groups: ["Estado Mayor Central"] }, "Guaviare": { level: 2, groups: ["Estado Mayor Central"] },
  "Vichada": { level: 1, groups: ["Disidencias FARC"] }, "Guainía": { level: 1, groups: ["Disidencias FARC"] },
  "Vaupés": { level: 1, groups: ["Disidencias FARC"] }, "Amazonas": { level: 0, groups: [] },
};
function compositeScore(dept: string, pirata = 0): number {
  const p = Math.min(pirata / 80, 1) * 35;
  const a = (ARMED[dept]?.level ?? 0) / 3 * 25;
  const n = ((NIGHT_RISK[dept] ?? 60) - 50) / 35 * 15;
  return Math.min(100, Math.round(p + a + n));
}
function riskLabel(s: number) {
  if (s < 20) return { label: "BAJO",     color: E.emerald, bg: "rgba(16,185,129,0.13)" };
  if (s < 45) return { label: "MODERADO", color: E.amber,   bg: "rgba(245,158,11,0.13)" };
  if (s < 70) return { label: "ALTO",     color: E.orange,  bg: "rgba(249,115,22,0.13)" };
  return       { label: "CRÍTICO",  color: E.red,     bg: "rgba(239,68,68,0.13)"  };
}
function canonicalize(raw: string) {
  const norm = raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  return Object.keys(ARMED).find(k =>
    k.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().startsWith(norm.slice(0,6))
  ) ?? "";
}
const BOGOTA_PIRATA_ALIASES = new Set(["bogota dc","bogota d.c.","bogota","santa fe de bogota"]);
function normPirataKey(s: string): string {
  const n = s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[,.]/g,"").toLowerCase().trim();
  return BOGOTA_PIRATA_ALIASES.has(n) ? "bogota dc" : n;
}
function fmtDist(m: number) {
  return m >= 1000 ? `${(m/1000).toFixed(1)} km` : `${Math.round(m)} m`;
}
function fmtTime(s: number) {
  if (s < 3600) return `${Math.round(s/60)} min`;
  const h = Math.floor(s/3600), m = Math.round((s%3600)/60);
  return `${h}h ${m}m`;
}

/* ─── Nominatim ─── */
interface NomResult { display_name: string; lat: string; lon: string; address?: { state?: string } }
const geoCache: Record<string, NomResult[]> = {};
async function searchNominatim(q: string): Promise<NomResult[]> {
  if (!q.trim() || q.length < 2) return [];
  const key = q.toLowerCase().trim();
  if (geoCache[key]) return geoCache[key];
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=6&countrycodes=co&accept-language=es&addressdetails=1`,
      { headers: { "User-Agent": "SafeNode-Dashboard/1.0" } }
    );
    const data: NomResult[] = await res.json();
    geoCache[key] = data;
    return data;
  } catch { return []; }
}
const deptCache: Record<string, string> = {};
async function getDept(lat: number, lng: number): Promise<string> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (deptCache[key]) return deptCache[key];
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&accept-language=es`,
      { headers: { "User-Agent": "SafeNode-Dashboard/1.0" } }
    );
    const data = await res.json();
    const st = data.address?.state ?? data.address?.province ?? "";
    deptCache[key] = st;
    return st;
  } catch { return ""; }
}

/* ─── Haversine util ─── */
function haversineDist(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}
function interpolateSegment(lat1: number, lng1: number, lat2: number, lng2: number, steps = 8): [number,number][] {
  const pts: [number,number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([lat1 + (lat2-lat1)*t, lng1 + (lng2-lng1)*t]);
  }
  return pts;
}
function buildFallbackRoute(wps: { lat: number; lng: number }[]): RouteResult {
  let totalDist = 0;
  const geometry: [number,number][] = [];
  for (let i = 0; i < wps.length; i++) {
    if (i > 0) totalDist += haversineDist(wps[i-1].lat, wps[i-1].lng, wps[i].lat, wps[i].lng);
    if (i < wps.length - 1) {
      const seg = interpolateSegment(wps[i].lat, wps[i].lng, wps[i+1].lat, wps[i+1].lng);
      geometry.push(...(i === 0 ? seg : seg.slice(1)));
    }
  }
  const avgSpeedMs = 60000 / 3600;
  return { geometry, distance: totalDist, duration: totalDist / avgSpeedMs, isEstimated: true };
}

/* ─── Route result type ─── */
interface RouteResult { geometry: [number,number][]; distance: number; duration: number; isEstimated?: boolean }

/* ─── Route parsers ─── */
function parseBRouterResponse(data: any): RouteResult | null {
  const feat = data?.geojson?.features?.[0];
  if (!feat?.geometry?.coordinates?.length) return null;
  const coords = feat.geometry.coordinates as [number, number, number][];
  return {
    geometry: coords.map(([lng, lat]) => [lat, lng] as [number, number]),
    distance: parseInt(feat.properties?.["track-length"] ?? "0", 10),
    duration: parseInt(feat.properties?.["total-time"] ?? "0", 10),
    isEstimated: false,
  };
}
function parseOsrmResponse(data: any): RouteResult | null {
  const route = data.routes?.[0];
  if (!route?.geometry?.coordinates?.length) return null;
  return {
    geometry: route.geometry.coordinates.map(([lng, lat]: number[]) => [lat, lng] as [number,number]),
    distance: route.distance,
    duration: route.duration,
    isEstimated: false,
  };
}

async function fetchRoute(wps: { lat: number; lng: number }[]): Promise<RouteResult | null> {
  if (wps.length < 2) return null;

  const coordStr = wps.map(w => `${w.lng},${w.lat}`).join(";");

  /* ── 1st try: BRouter via our API proxy (road-following, works from cloud) ── */
  try {
    const ctrl1 = new AbortController();
    const t1 = setTimeout(() => ctrl1.abort(), 15000);
    const proxyRes = await fetch(`/api/route?coords=${encodeURIComponent(coordStr)}`, { signal: ctrl1.signal });
    clearTimeout(t1);
    if (proxyRes.ok) {
      const data = await proxyRes.json();
      const parsed = parseBRouterResponse(data);
      if (parsed) return parsed;
    }
  } catch { /* fall through */ }

  /* ── 2nd try: direct OSRM from browser (in case user has access) ── */
  try {
    const ctrl2 = new AbortController();
    const t2 = setTimeout(() => ctrl2.abort(), 8000);
    const directRes = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coordStr}?geometries=geojson&overview=full`,
      { signal: ctrl2.signal }
    );
    clearTimeout(t2);
    if (directRes.ok) {
      const data = await directRes.json();
      const parsed = parseOsrmResponse(data);
      if (parsed) return parsed;
    }
  } catch { /* fall through */ }

  /* ── Fallback: haversine straight-line (always works) ── */
  return buildFallbackRoute(wps);
}

/* ─── Waypoint type ─── */
type WPType = "origin" | "via" | "dest";
interface WP { lat: number; lng: number; name: string; type: WPType }

/* ─── Pin icon ─── */
function pinIcon(type: WPType, n: number, pulse = false) {
  const color = type === "origin" ? E.emerald : type === "dest" ? "#ff4757" : E.amber;
  const label = type === "origin" ? "A" : type === "dest" ? "B" : `${n}`;
  const pulse_ring = pulse
    ? `<div style="position:absolute;inset:-6px;border-radius:50%;border:2px solid ${color};animation:pls 1.2s ease-out infinite;opacity:0.6"></div>` : "";
  return L.divIcon({
    className: "",
    iconSize: [32, 44],
    iconAnchor: [16, 44],
    popupAnchor: [0, -44],
    html: `
      <style>@keyframes pls{0%{transform:scale(1);opacity:0.6}100%{transform:scale(1.8);opacity:0}}</style>
      <div style="position:relative;display:inline-block">
        ${pulse_ring}
        <svg width="32" height="44" viewBox="0 0 32 44" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M16 2C9.37 2 4 7.37 4 14C4 23 16 42 16 42C16 42 28 23 28 14C28 7.37 22.63 2 16 2Z" fill="${color}" stroke="rgba(0,0,0,0.3)" stroke-width="1.5"/>
          <circle cx="16" cy="14" r="7" fill="white" fill-opacity="0.95"/>
          <text x="16" y="18" text-anchor="middle" font-size="9" font-weight="800" fill="${color}" font-family="system-ui,sans-serif">${label}</text>
        </svg>
      </div>`,
  });
}

/* ─── Map fly-to helper ─── */
function FlyTo({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => { map.flyTo([lat, lng], Math.max(map.getZoom(), 10), { duration: 1 }); }, [lat, lng]);
  return null;
}

/* Captures the Leaflet map instance into a ref so parent component can
   disable/enable map dragging while a marker drag is in progress. */
function MapRefCapture({ mapRef }: { mapRef: React.MutableRefObject<L.Map | null> }) {
  const map = useMap();
  mapRef.current = map;
  return null;
}

/* Unified drag-behavior component that handles two scenarios in capture phase:
   1. Marker drag  → freeze map pan; re-enable on mouseup
   2. Route-line drag → freeze map pan + show ghost pin while dragging;
      on mouseup call onInteract() to insert a via at the release position. */
function MapDragBehavior({
  routeResult,
  onInteract,
}: {
  routeResult: RouteResult | null;
  onInteract: (lat: number, lng: number) => void;
}) {
  const map = useMap();
  const [ghostPos, setGhostPos] = useState<[number, number] | null>(null);

  const routeResultRef = useRef(routeResult);
  routeResultRef.current = routeResult;
  const onInteractRef = useRef(onInteract);
  onInteractRef.current = onInteract;

  const ghostIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="width:20px;height:20px;border-radius:50%;background:rgba(0,212,255,0.35);border:2px dashed #00d4ff;box-shadow:0 0 10px rgba(0,212,255,0.7);"></div>`,
    iconSize: [20, 20], iconAnchor: [10, 10],
  }), []);

  useEffect(() => {
    const container = map.getContainer();

    const onMouseDown = (e: MouseEvent) => {
      const t = e.target;
      const isMarker = !!(t as HTMLElement)?.closest?.(".leaflet-marker-icon, .leaflet-marker-shadow");
      const isRoute = !routeResultRef.current?.isEstimated
        && t instanceof SVGElement
        && !!(t as SVGElement)?.closest?.(".leaflet-interactive");

      if (!isMarker && !isRoute) return;

      map.dragging.disable();

      if (isMarker) {
        // Marker: just disable pan, let Leaflet's own marker-drag system run
        const onUp = () => { map.dragging.enable(); document.removeEventListener("mouseup", onUp); };
        document.addEventListener("mouseup", onUp);
        return;
      }

      // Route line: show ghost while dragging, insert via on mouseup
      const startLL = map.mouseEventToLatLng(e);
      let moved = false;

      const onMove = (me: MouseEvent) => {
        moved = true;
        const p = map.mouseEventToLatLng(me);
        setGhostPos([p.lat, p.lng]);
      };

      const onUp = (me: MouseEvent) => {
        map.dragging.enable();
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        setGhostPos(null);
        const endLL = map.mouseEventToLatLng(me);
        const insertLL = moved && endLL.distanceTo(startLL) > 50 ? endLL : startLL;
        onInteractRef.current(insertLL.lat, insertLL.lng);
      };

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    };

    container.addEventListener("mousedown", onMouseDown, { capture: true });
    return () => container.removeEventListener("mousedown", onMouseDown, true);
  }, [map]);

  return ghostPos ? (
    <Marker position={ghostPos} icon={ghostIcon} interactive={false} />
  ) : null;
}

/* ─── Click handler — uses a stable handler object via useMemo so the
       Leaflet event listener is registered only once. The callback ref is
       updated synchronously on every render to always reflect the latest state. ─── */
function MapClick({ onAdd }: { onAdd: (lat: number, lng: number) => void }) {
  const onAddRef = useRef(onAdd);
  onAddRef.current = onAdd; // always current, no stale closure
  const handlers = useMemo(() => ({
    click: (e: L.LeafletMouseEvent) => { onAddRef.current(e.latlng.lat, e.latlng.lng); },
  }), []); // stable reference → useMapEvents runs once
  useMapEvents(handlers);
  return null;
}

/* ─── Search input with dropdown ─── */
interface SearchInputProps {
  label: string; icon: string; value: string; color: string;
  onChange: (v: string) => void;
  onSelect: (r: NomResult) => void;
  onClear: () => void;
  placeholder: string; dark: boolean; locked: boolean;
}
function SearchInput({ label, icon, value, color, onChange, onSelect, onClear, placeholder, dark, locked }: SearchInputProps) {
  const [suggestions, setSuggestions] = useState<NomResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const textMain = dark ? "#e2eaf4" : "#1a2a3a";
  const textMuted = dark ? E.textDim : "#64748b";
  const borderC = dark ? E.border : "rgba(0,0,0,0.07)";
  const inputBg = dark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)";
  const dropBg = dark ? "#111827" : "#ffffff";

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => { document.removeEventListener("mousedown", handler); };
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const handle = (v: string) => {
    onChange(v);
    if (timer.current) clearTimeout(timer.current);
    if (v.length < 2) { setSuggestions([]); setOpen(false); return; }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const res = await searchNominatim(v);
      setSuggestions(res);
      setOpen(res.length > 0);
      setLoading(false);
    }, 350);
  };

  const shortName = (dn: string) => dn.split(",").slice(0, 2).join(",");

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <div style={{ fontSize: "9px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "4px" }}>{label}</div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", background: inputBg, border: `1px solid ${locked ? color+"44" : borderC}`, borderRadius: "8px", padding: "7px 10px", transition: "border-color 0.2s" }}>
        <div style={{ fontSize: "16px", flexShrink: 0 }}>{icon}</div>
        <input
          type="text"
          value={value}
          onChange={e => !locked && handle(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          placeholder={locked ? "" : placeholder}
          readOnly={locked}
          style={{
            flex: 1, background: "transparent", border: "none", outline: "none",
            color: locked ? color : textMain, fontSize: "12px", fontWeight: locked ? 600 : 400,
            cursor: locked ? "default" : "text",
          }}
        />
        {loading && <span style={{ fontSize: "10px", color: E.cyan, flexShrink: 0 }}>⟳</span>}
        {locked && (
          <button onClick={onClear} title="Cambiar"
            style={{ background: "transparent", border: "none", cursor: "pointer", color: textMuted, fontSize: "14px", padding: "0 2px", lineHeight: 1, flexShrink: 0 }}>
            ×
          </button>
        )}
      </div>
      {open && suggestions.length > 0 && (
        <div style={{
          position: "absolute", top: "100%", left: 0, right: 0, zIndex: 9999,
          background: dropBg, border: `1px solid ${borderC}`, borderRadius: "8px",
          marginTop: "4px", overflow: "hidden", boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
        }}>
          {suggestions.map((s, i) => (
            <div key={i}
              onMouseDown={() => { onSelect(s); setOpen(false); setSuggestions([]); }}
              style={{
                padding: "9px 12px", cursor: "pointer", borderBottom: i < suggestions.length-1 ? `1px solid ${borderC}` : "none",
                transition: "background 0.15s",
              }}
              onMouseEnter={e => (e.currentTarget.style.background = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)")}
              onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
            >
              <div style={{ fontSize: "11px", fontWeight: 600, color: textMain }}>{shortName(s.display_name)}</div>
              <div style={{ fontSize: "9px", color: textMuted, marginTop: "2px" }}>{s.display_name.split(",").slice(2, 4).join(",").trim()}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ════════ STATIC DATASETS ════════ */

/* Centroides departamentales para marcadores de cierres */
const DEPT_CENTROIDS: Record<string, [number, number]> = {
  "Antioquia": [6.7009, -75.5128], "Atlántico": [10.6966, -74.8741], "Bolívar": [8.6704, -74.0328],
  "Boyacá": [5.4546, -73.3626], "Caldas": [5.2985, -75.2479], "Caquetá": [0.8699, -73.8419],
  "Cauca": [2.5359, -76.5956], "Cesar": [9.3373, -73.6536], "Chocó": [5.6940, -76.6583],
  "Córdoba": [8.3371, -75.4827], "Cundinamarca": [4.5709, -74.2973], "Huila": [2.5359, -75.5277],
  "La Guajira": [11.3548, -72.5205], "Magdalena": [10.3930, -74.3983], "Meta": [3.9960, -73.5493],
  "Nariño": [1.2892, -77.3579], "Norte de Santander": [7.9463, -72.8988], "Quindío": [4.5361, -75.6728],
  "Risaralda": [5.3158, -75.9929], "Santander": [6.6437, -73.6536], "Sucre": [9.0417, -75.0202],
  "Tolima": [3.7988, -75.1932], "Valle del Cauca": [3.8008, -76.6413], "Arauca": [6.9497, -71.6421],
  "Casanare": [5.3369, -72.3943], "Putumayo": [0.4359, -76.6400], "Amazonas": [-2.5933, -72.1944],
  "Guainía": [2.5854, -68.5247], "Guaviare": [2.1067, -72.9480], "Vaupés": [0.8554, -70.8118],
  "Vichada": [4.4234, -69.2877], "San Andrés": [12.5567, -81.7185], "Bogotá D.C.": [4.7109, -74.0721],
};

/* Municipios y ciudades clave para geocodificación de cierres oficiales */
const MUNICIPIOS_COORDS: Record<string, [number, number]> = {
  "bogotá": [4.7109, -74.0721], "bogota": [4.7109, -74.0721],
  "medellín": [6.2442, -75.5812], "medellin": [6.2442, -75.5812],
  "cali": [3.4516, -76.5320],
  "barranquilla": [10.9639, -74.7964],
  "cartagena": [10.3910, -75.4794],
  "buenaventura": [3.8801, -77.0311],
  "villavicencio": [4.1533, -73.6371],
  "manizales": [5.0703, -75.5138],
  "pereira": [4.8087, -75.6906],
  "armenia": [4.5388, -75.6745],
  "ibagué": [4.4389, -75.2322], "ibague": [4.4389, -75.2322],
  "neiva": [2.9273, -75.2819],
  "pasto": [1.2136, -77.2811],
  "bucaramanga": [7.1253, -73.1198],
  "cúcuta": [7.8939, -72.5078], "cucuta": [7.8939, -72.5078],
  "santa marta": [11.2408, -74.2110],
  "montería": [8.7574, -75.8908], "monteria": [8.7574, -75.8908],
  "sincelejo": [9.3047, -75.3978],
  "valledupar": [10.4631, -73.2532],
  "florencia": [1.6144, -75.6062],
  "mocoa": [1.1523, -76.6482],
  "quibdó": [5.6919, -76.6583], "quibdo": [5.6919, -76.6583],
  "riohacha": [11.5444, -72.9072],
  "popayán": [2.4448, -76.6147], "popayan": [2.4448, -76.6147],
  "tunja": [5.5353, -73.3678],
  "duitama": [5.8268, -73.0250],
  "sogamoso": [5.7192, -72.9349],
  "honda": [5.2050, -74.7389],
  "girardot": [4.3065, -74.8019],
  "la dorada": [5.4553, -74.6600],
  "barrancabermeja": [7.0656, -73.8542],
  "ocaña": [8.2384, -73.3569], "ocana": [8.2384, -73.3569],
  "palmira": [3.5394, -76.3036],
  "buga": [3.9022, -76.3011],
  "tuluá": [4.0839, -76.1959], "tulua": [4.0839, -76.1959],
  "yopal": [5.3378, -72.3967],
  "arauca": [7.0897, -70.7619],
  "puerto boyacá": [5.9847, -74.5861], "puerto boyaca": [5.9847, -74.5861],
  "la virginia": [4.9017, -75.8756],
  "aguachica": [8.3097, -73.6156],
  "puerto wilches": [7.3497, -73.9022],
  "san gil": [6.5523, -73.1359],
  "vélez": [6.0075, -73.6783], "velez": [6.0075, -73.6783],
  "chiquinquirá": [5.6151, -73.8176], "chiquinquira": [5.6151, -73.8176],
  "zipaquirá": [5.0227, -74.0062], "zipaquira": [5.0227, -74.0062],
  "facatativá": [4.8150, -74.3567], "facatativa": [4.8150, -74.3567],
  "fusagasugá": [4.3419, -74.3636], "fusagasuga": [4.3419, -74.3636],
  "la mesa": [4.6350, -74.4683],
  "villeta": [5.0181, -74.4722],
  "garzón": [2.1994, -75.6297], "garzon": [2.1994, -75.6297],
  "la plata": [2.3875, -75.8936],
  "campoalegre": [2.6875, -75.3317],
  "la unión": [4.5369, -76.1028], "la union": [4.5369, -76.1028],
  "roldanillo": [4.4078, -76.1583],
  "el cerrito": [3.6964, -76.3011],
  "cartago": [4.7450, -75.9150],
  "anserma": [5.2108, -75.7894],
  "riosucio": [5.4211, -75.7086],
  "la ceja": [6.0317, -75.4358],
  "marinilla": [6.1769, -75.3283],
  "el santuario": [6.1286, -75.2658],
  "apartadó": [7.8831, -76.6250], "apartado": [7.8831, -76.6250],
  "turbo": [8.0978, -76.7283],
  "caucasia": [7.9878, -75.1978],
  "yarumal": [7.0036, -75.4175],
  "santa rosa de osos": [6.6386, -75.4622],
  "el bagre": [7.5947, -74.8108],
  "puerto berrío": [6.4900, -74.4058], "puerto berrio": [6.4900, -74.4058],
  "magangué": [9.2394, -74.7517], "magangue": [9.2394, -74.7517],
  "mompós": [9.2406, -74.4281], "mompos": [9.2406, -74.4281],
  "el banco": [9.0022, -73.9756],
  "ciénaga": [11.0050, -74.2508], "cienaga": [11.0050, -74.2508],
  "fundación": [10.5222, -74.1883], "fundacion": [10.5222, -74.1883],
};

/** Geocodifica un texto de localización — busca municipio → depto centroide */
function geocodeClosure(text: string, dept: string): [number, number] | null {
  const lower = (text + " " + dept).toLowerCase();
  for (const [key, coords] of Object.entries(MUNICIPIOS_COORDS)) {
    if (lower.includes(key)) return coords;
  }
  return DEPT_CENTROIDS[dept] ?? null;
}

interface Peaje { name: string; lat: number; lng: number; dept: string; via: string; tarifa: string }
const PEAJES: Peaje[] = [
  { name: "Marahuaco", lat: 10.5745, lng: -75.4507, dept: "Bolívar", via: "Troncal del Caribe", tarifa: "Cat II: $11.600 | Cat IV: $18.300 | Cat VI: $38.200" },
  { name: "Caiquero", lat: 5.0654, lng: -74.4144, dept: "Cundinamarca", via: "Ruta Bogotá-Honda", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Pubenza", lat: 4.4033, lng: -74.7315, dept: "Cundinamarca", via: "Ruta Bogotá-Girardot", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Arcabuco", lat: 5.7950, lng: -73.4776, dept: "Boyacá", via: "Ruta Bogotá-Tunja", tarifa: "Cat II: $11.200 | Cat IV: $17.800 | Cat VI: $37.400" },
  { name: "Oiba", lat: 6.1783, lng: -73.3332, dept: "Santander", via: "Ruta Bucaramanga", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "La Cabaña", lat: 4.9700, lng: -75.1800, dept: "Caldas", via: "Ruta Medellín-Bogotá", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Camoa", lat: 4.1200, lng: -73.6300, dept: "Meta", via: "Ruta Bogotá-Villavicencio", tarifa: "Cat II: $12.100 | Cat IV: $19.200 | Cat VI: $40.100" },
  { name: "Pipiral", lat: 4.3500, lng: -73.9200, dept: "Meta", via: "Ruta Bogotá-Villavicencio", tarifa: "Cat II: $12.100 | Cat IV: $19.200 | Cat VI: $40.100" },
  { name: "El Triunfo", lat: 3.7200, lng: -76.2100, dept: "Valle del Cauca", via: "Ruta Cali-Buenaventura", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "La Paila", lat: 4.3550, lng: -75.9700, dept: "Valle del Cauca", via: "Panamericana Cali-Pereira", tarifa: "Cat II: $11.200 | Cat IV: $17.800 | Cat VI: $37.400" },
  { name: "Mulalo", lat: 4.6800, lng: -75.7300, dept: "Valle del Cauca", via: "Panamericana Cali-Bogotá", tarifa: "Cat II: $11.200 | Cat IV: $17.800 | Cat VI: $37.400" },
  { name: "La Virginia", lat: 4.9000, lng: -75.8700, dept: "Risaralda", via: "Ruta Pereira-Medellín", tarifa: "Cat II: $10.600 | Cat IV: $16.900 | Cat VI: $35.200" },
  { name: "Irra", lat: 5.2100, lng: -75.5600, dept: "Caldas", via: "Autopista Medellín-Cali", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Palogrande", lat: 5.8600, lng: -75.5900, dept: "Antioquia", via: "Autopista Medellín Sur", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Primavera", lat: 6.2800, lng: -75.5400, dept: "Antioquia", via: "Autopista Medellín Norte", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Hatillo", lat: 6.4100, lng: -75.3700, dept: "Antioquia", via: "Autopista Medellín-Bogotá", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Ciénaga de Oro", lat: 8.8700, lng: -75.6200, dept: "Córdoba", via: "Troncal del Caribe", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Caucasia", lat: 7.9800, lng: -75.1900, dept: "Antioquia", via: "Troncal del Caribe", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "San Roque", lat: 6.4800, lng: -74.8500, dept: "Antioquia", via: "Ruta del Sol", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "El Korán", lat: 9.2800, lng: -74.7700, dept: "Bolívar", via: "Ruta del Sol", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Pelaya", lat: 9.0100, lng: -73.6700, dept: "Cesar", via: "Ruta del Sol Norte", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Bosconia", lat: 9.9700, lng: -73.9000, dept: "Cesar", via: "Troncal del Caribe Este", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "San Alberto", lat: 7.7700, lng: -73.3900, dept: "Cesar", via: "Ruta Bucaramanga-Cúcuta", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Pescadero", lat: 6.8800, lng: -73.0500, dept: "Santander", via: "Troncal Central Norte", tarifa: "Cat II: $11.600 | Cat IV: $18.500 | Cat VI: $38.900" },
  { name: "Lebrija", lat: 7.1200, lng: -73.2200, dept: "Santander", via: "Ruta Bucaramanga-Cúcuta", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Pamplona", lat: 7.3700, lng: -72.6500, dept: "Norte de Santander", via: "Ruta Cúcuta", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Pitalito", lat: 1.8600, lng: -76.0500, dept: "Huila", via: "Ruta Pasto-Bogotá", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "San Francisco", lat: 1.6100, lng: -76.9000, dept: "Putumayo", via: "Ruta Pasto-Mocoa", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Chachagüí", lat: 1.3600, lng: -77.2800, dept: "Nariño", via: "Panamericana Pasto", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Rumichaca", lat: 0.8100, lng: -77.6600, dept: "Nariño", via: "Panamericana Sur", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "El Rosal", lat: 4.8700, lng: -74.2700, dept: "Cundinamarca", via: "Ruta Bogotá-Medellín", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Tobia Grande", lat: 5.1100, lng: -74.3600, dept: "Cundinamarca", via: "Ruta Bogotá-Medellín", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Puerto Salgar", lat: 5.5400, lng: -74.6500, dept: "Cundinamarca", via: "Troncal del Magdalena", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "Tobiagrande", lat: 5.0200, lng: -74.3900, dept: "Cundinamarca", via: "Ruta Bogotá-Medellín", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
  { name: "La Tribuna", lat: 4.5000, lng: -74.4800, dept: "Cundinamarca", via: "Ruta Bogotá-Girardot", tarifa: "Cat II: $10.900 | Cat IV: $17.300 | Cat VI: $36.100" },
];

interface Bascula { name: string; lat: number; lng: number; dept: string; via: string; dir: string }
const BASCULAS: Bascula[] = [
  { name: "Básc. Bosa", lat: 4.5800, lng: -74.1900, dept: "Bogotá D.C.", via: "Autopista Sur", dir: "Ambos sentidos" },
  { name: "Básc. Fontibón", lat: 4.6800, lng: -74.1400, dept: "Bogotá D.C.", via: "Autopista Medellín", dir: "Ambos sentidos" },
  { name: "Básc. Briceño", lat: 5.0200, lng: -74.0600, dept: "Cundinamarca", via: "Autopista Norte", dir: "Ambos sentidos" },
  { name: "Básc. Tocaima", lat: 4.4600, lng: -74.6500, dept: "Cundinamarca", via: "Ruta Bogotá-Girardot", dir: "Ambos sentidos" },
  { name: "Básc. Honda", lat: 5.2100, lng: -74.7500, dept: "Tolima", via: "Troncal Magdalena", dir: "Ambos sentidos" },
  { name: "Básc. La Dorada", lat: 5.4500, lng: -74.6600, dept: "Caldas", via: "Troncal Magdalena", dir: "Ambos sentidos" },
  { name: "Básc. Puerto Triunfo", lat: 5.8800, lng: -74.7100, dept: "Antioquia", via: "Autopista Medellín-Bogotá", dir: "Ambos sentidos" },
  { name: "Básc. Caucasia", lat: 7.9700, lng: -75.1900, dept: "Antioquia", via: "Troncal Caribe", dir: "Ambos sentidos" },
  { name: "Básc. Planeta Rica", lat: 8.4100, lng: -75.5900, dept: "Córdoba", via: "Troncal Caribe", dir: "Ambos sentidos" },
  { name: "Básc. Bello", lat: 6.3400, lng: -75.5600, dept: "Antioquia", via: "Autopista Medellín Norte", dir: "Ambos sentidos" },
  { name: "Básc. Itagüí", lat: 6.1700, lng: -75.6100, dept: "Antioquia", via: "Autopista Medellín Sur", dir: "Ambos sentidos" },
  { name: "Básc. Rionegro", lat: 6.1500, lng: -75.3700, dept: "Antioquia", via: "Vía Llanogrande", dir: "Ambos sentidos" },
  { name: "Básc. Palmira", lat: 3.5500, lng: -76.3000, dept: "Valle del Cauca", via: "Panamericana Sur", dir: "Ambos sentidos" },
  { name: "Básc. Yumbo", lat: 3.5900, lng: -76.5100, dept: "Valle del Cauca", via: "Cali-Buenaventura", dir: "Ambos sentidos" },
  { name: "Básc. Jamundí", lat: 3.2600, lng: -76.5400, dept: "Valle del Cauca", via: "Panamericana Sur", dir: "Ambos sentidos" },
  { name: "Básc. Pereira Sur", lat: 4.8100, lng: -75.6800, dept: "Risaralda", via: "Autopista del Café", dir: "Ambos sentidos" },
  { name: "Básc. Manizales", lat: 5.0600, lng: -75.5100, dept: "Caldas", via: "Autopista del Café", dir: "Ambos sentidos" },
  { name: "Básc. Bucaramanga", lat: 7.0900, lng: -73.1300, dept: "Santander", via: "Troncal Central", dir: "Ambos sentidos" },
  { name: "Básc. Cúcuta", lat: 7.8700, lng: -72.5000, dept: "Norte de Santander", via: "Ruta 55", dir: "Ambos sentidos" },
  { name: "Básc. Barranquilla", lat: 11.0000, lng: -74.8600, dept: "Atlántico", via: "Troncal Caribe", dir: "Ambos sentidos" },
  { name: "Básc. Cartagena", lat: 10.3900, lng: -75.5100, dept: "Bolívar", via: "Ruta del Caribe", dir: "Ambos sentidos" },
  { name: "Básc. Pasto", lat: 1.2100, lng: -77.2800, dept: "Nariño", via: "Panamericana Sur", dir: "Ambos sentidos" },
  { name: "Básc. Villavicencio", lat: 4.1400, lng: -73.6400, dept: "Meta", via: "Ruta Bogotá-Llanos", dir: "Ambos sentidos" },
  { name: "Básc. Neiva", lat: 2.9300, lng: -75.2800, dept: "Huila", via: "Ruta Sur", dir: "Ambos sentidos" },
];

/* ════════ FUERZAS MILITARES — DATASET PÚBLICO ════════
   Fuentes: ejercito.mil.co · armada.mil.co · fac.mil.co · policia.gov.co · mindefensa.gov.co
   Información de carácter público institucional — sin datos operacionales clasificados.
════════════════════════════════════════════════════════ */

type MilitaryBranch = "ejercito" | "armada" | "fuerza_aerea" | "policia";
interface MilitaryUnit {
  id: string;
  name: string;
  shortName: string;
  type: MilitaryBranch;
  division?: string;
  city: string;
  department: string;
  lat: number; lng: number;
  depts: string[];
  phone: string;
  emergency: string;
  role: string;
  website?: string;
}

const MILITARY_UNITS: MilitaryUnit[] = [
  /* ── EJÉRCITO NACIONAL — DIVISIONES ─────────────────────── */
  {
    id: "div1", name: "Primera División del Ejército", shortName: "1ª División", type: "ejercito", division: "División",
    city: "Bogotá D.C.", department: "Bogotá D.C.", lat: 4.6572, lng: -74.0969,
    depts: ["Bogotá D.C.", "Cundinamarca", "Boyacá", "Tolima"],
    phone: "601 315 0111", emergency: "159", role: "Comando operacional — centro del país",
    website: "https://www.ejercito.mil.co",
  },
  {
    id: "div2", name: "Segunda División del Ejército", shortName: "2ª División", type: "ejercito", division: "División",
    city: "Bucaramanga", department: "Santander", lat: 7.0700, lng: -73.0600,
    depts: ["Santander", "Norte de Santander", "Bolívar"],
    phone: "607 643 5000", emergency: "159", role: "Comando operacional — nororiente",
    website: "https://www.ejercito.mil.co",
  },
  {
    id: "div3", name: "Tercera División del Ejército", shortName: "3ª División", type: "ejercito", division: "División",
    city: "Cali", department: "Valle del Cauca", lat: 3.4200, lng: -76.5200,
    depts: ["Valle del Cauca", "Cauca", "Nariño", "Huila"],
    phone: "602 399 3000", emergency: "159", role: "Comando operacional — suroccidente",
    website: "https://www.ejercito.mil.co",
  },
  {
    id: "div4", name: "Cuarta División del Ejército", shortName: "4ª División", type: "ejercito", division: "División",
    city: "Villavicencio", department: "Meta", lat: 4.1400, lng: -73.6200,
    depts: ["Meta", "Casanare", "Arauca", "Vichada", "Guaviare"],
    phone: "608 662 7100", emergency: "159", role: "Comando operacional — Llanos Orientales",
    website: "https://www.ejercito.mil.co",
  },
  {
    id: "div6", name: "Sexta División del Ejército", shortName: "6ª División", type: "ejercito", division: "División",
    city: "Florencia", department: "Caquetá", lat: 1.6100, lng: -75.5900,
    depts: ["Caquetá", "Putumayo", "Amazonas", "Vaupés"],
    phone: "608 434 8000", emergency: "159", role: "Comando operacional — Amazonía",
    website: "https://www.ejercito.mil.co",
  },
  {
    id: "div7", name: "Séptima División del Ejército", shortName: "7ª División", type: "ejercito", division: "División",
    city: "Medellín", department: "Antioquia", lat: 6.2300, lng: -75.5700,
    depts: ["Antioquia", "Córdoba", "Chocó"],
    phone: "604 385 0000", emergency: "159", role: "Comando operacional — noroccidente",
    website: "https://www.ejercito.mil.co",
  },
  /* ── EJÉRCITO NACIONAL — BRIGADAS TERRITORIALES ─────────── */
  {
    id: "brig1", name: "Brigada 1 de Infantería", shortName: "Brig. 1", type: "ejercito", division: "1ª División",
    city: "Honda", department: "Tolima", lat: 5.2050, lng: -74.7389,
    depts: ["Cundinamarca", "Tolima", "Boyacá"],
    phone: "868 251 1700", emergency: "159", role: "Seguridad corredor Magdalena medio",
  },
  {
    id: "brig2", name: "Brigada 2 de Infantería", shortName: "Brig. 2", type: "ejercito", division: "2ª División",
    city: "Bucaramanga", department: "Santander", lat: 7.1253, lng: -73.1198,
    depts: ["Santander"],
    phone: "607 657 5000", emergency: "159", role: "Seguridad territorial — Santander",
  },
  {
    id: "brig3", name: "Brigada 3 de Infantería", shortName: "Brig. 3", type: "ejercito", division: "3ª División",
    city: "Cali", department: "Valle del Cauca", lat: 3.4516, lng: -76.5320,
    depts: ["Valle del Cauca"],
    phone: "602 551 4141", emergency: "159", role: "Seguridad territorial — Valle del Cauca",
  },
  {
    id: "brig4", name: "Brigada 4 de Infantería", shortName: "Brig. 4", type: "ejercito", division: "7ª División",
    city: "Medellín", department: "Antioquia", lat: 6.2442, lng: -75.5812,
    depts: ["Antioquia"],
    phone: "604 385 3000", emergency: "159", role: "Seguridad territorial — Antioquia centro",
  },
  {
    id: "brig5", name: "Brigada 5 de Infantería", shortName: "Brig. 5", type: "ejercito", division: "2ª División",
    city: "Bucaramanga", department: "Santander", lat: 7.1400, lng: -73.1400,
    depts: ["Santander", "Sur de Bolívar"],
    phone: "607 643 9000", emergency: "159", role: "Operaciones especiales — Magdalena Medio",
  },
  {
    id: "brig6", name: "Brigada 6 de Infantería", shortName: "Brig. 6", type: "ejercito", division: "3ª División",
    city: "Ibagué", department: "Tolima", lat: 4.4389, lng: -75.2322,
    depts: ["Tolima", "Huila"],
    phone: "608 261 8000", emergency: "159", role: "Seguridad territorial — Tolima y Huila",
  },
  {
    id: "brig7", name: "Brigada 7 de Infantería", shortName: "Brig. 7", type: "ejercito", division: "4ª División",
    city: "Villavicencio", department: "Meta", lat: 4.1533, lng: -73.6371,
    depts: ["Meta"],
    phone: "608 662 7200", emergency: "159", role: "Seguridad territorial — Meta y acceso Llanos",
  },
  {
    id: "brig8", name: "Brigada 8 de Infantería", shortName: "Brig. 8", type: "ejercito", division: "3ª División",
    city: "Pasto", department: "Nariño", lat: 1.2136, lng: -77.2811,
    depts: ["Nariño"],
    phone: "602 723 9000", emergency: "159", role: "Seguridad territorial — Nariño y frontera Ecuador",
  },
  {
    id: "brig11", name: "Brigada 11 de Infantería", shortName: "Brig. 11", type: "ejercito", division: "7ª División",
    city: "Montería", department: "Córdoba", lat: 8.7574, lng: -75.8908,
    depts: ["Córdoba", "Sucre"],
    phone: "604 782 7000", emergency: "159", role: "Seguridad territorial — Córdoba y Sucre",
  },
  {
    id: "brig12", name: "Brigada 12 de Infantería", shortName: "Brig. 12", type: "ejercito", division: "6ª División",
    city: "Florencia", department: "Caquetá", lat: 1.6144, lng: -75.6062,
    depts: ["Caquetá"],
    phone: "608 434 8200", emergency: "159", role: "Seguridad territorial — Caquetá",
  },
  {
    id: "brig13", name: "Brigada 13 de Infantería", shortName: "Brig. 13", type: "ejercito", division: "1ª División",
    city: "Bogotá D.C.", department: "Bogotá D.C.", lat: 4.6800, lng: -74.1200,
    depts: ["Bogotá D.C.", "Cundinamarca"],
    phone: "601 315 0200", emergency: "159", role: "Defensa capital — Bogotá y Cundinamarca",
  },
  {
    id: "brig14", name: "Brigada 14 de Infantería (Fuerza de Tarea Conjunta)", shortName: "Brig. 14 / FTC", type: "ejercito", division: "7ª División",
    city: "Apartadó", department: "Antioquia", lat: 7.8831, lng: -76.6250,
    depts: ["Antioquia", "Chocó"],
    phone: "604 828 7000", emergency: "159", role: "Operaciones Urabá — Bajo Atrato",
  },
  {
    id: "brig16", name: "Brigada 16 de Infantería", shortName: "Brig. 16", type: "ejercito", division: "4ª División",
    city: "Yopal", department: "Casanare", lat: 5.3378, lng: -72.3967,
    depts: ["Casanare"],
    phone: "608 635 8000", emergency: "159", role: "Seguridad territorial — Casanare y oleoductos",
  },
  {
    id: "brig18", name: "Brigada 18 de Infantería", shortName: "Brig. 18", type: "ejercito", division: "4ª División",
    city: "Arauca", department: "Arauca", lat: 7.0897, lng: -70.7619,
    depts: ["Arauca"],
    phone: "607 885 7100", emergency: "159", role: "Seguridad territorial — Arauca y frontera Venezuela",
  },
  {
    id: "brig22", name: "Brigada 22 de Infantería", shortName: "Brig. 22", type: "ejercito", division: "4ª División",
    city: "Yopal", department: "Casanare", lat: 5.3500, lng: -72.3700,
    depts: ["Casanare", "Meta Norte"],
    phone: "608 635 8100", emergency: "159", role: "Seguridad vías — corredor petrolero Llanos",
  },
  {
    id: "brig23", name: "Brigada 23 de Infantería", shortName: "Brig. 23", type: "ejercito", division: "3ª División",
    city: "Popayán", department: "Cauca", lat: 2.4448, lng: -76.6147,
    depts: ["Cauca"],
    phone: "602 824 8000", emergency: "159", role: "Seguridad territorial — Cauca",
  },
  {
    id: "brig26", name: "Brigada 26 de Infantería", shortName: "Brig. 26", type: "ejercito", division: "6ª División",
    city: "Mocoa", department: "Putumayo", lat: 1.1523, lng: -76.6482,
    depts: ["Putumayo"],
    phone: "608 429 1000", emergency: "159", role: "Seguridad territorial — Putumayo y frontera Ecuador",
  },
  {
    id: "brig27", name: "Brigada 27 de Infantería", shortName: "Brig. 27", type: "ejercito", division: "6ª División",
    city: "San José del Guaviare", department: "Guaviare", lat: 2.5667, lng: -72.6389,
    depts: ["Guaviare", "Vaupés"],
    phone: "608 584 8000", emergency: "159", role: "Seguridad territorial — Guaviare y selva oriental",
  },
  {
    id: "brig29", name: "Brigada 29 de Infantería", shortName: "Brig. 29", type: "ejercito", division: "3ª División",
    city: "Melgar", department: "Tolima", lat: 4.2025, lng: -74.6383,
    depts: ["Tolima", "Cundinamarca Sur"],
    phone: "608 247 8000", emergency: "159", role: "Entrenamiento y reserva estratégica",
  },
  {
    id: "brig30", name: "Brigada 30 de Infantería", shortName: "Brig. 30", type: "ejercito", division: "2ª División",
    city: "Cúcuta", department: "Norte de Santander", lat: 7.8939, lng: -72.5078,
    depts: ["Norte de Santander"],
    phone: "607 583 7000", emergency: "159", role: "Seguridad territorial — Norte de Santander y frontera Venezuela",
  },
  /* ── ARMADA NACIONAL ─────────────────────────────────────── */
  {
    id: "nav_caribe", name: "Fuerza Naval del Caribe", shortName: "FN Caribe", type: "armada", division: "Armada",
    city: "Cartagena", department: "Bolívar", lat: 10.3910, lng: -75.4794,
    depts: ["Bolívar", "Atlántico", "Magdalena", "Sucre", "Córdoba", "La Guajira", "Cesar"],
    phone: "605 665 0000", emergency: "146", role: "Control marítimo y fluvial — Caribe colombiano",
    website: "https://www.armada.mil.co",
  },
  {
    id: "nav_pacifico", name: "Fuerza Naval del Pacífico", shortName: "FN Pacífico", type: "armada", division: "Armada",
    city: "Buenaventura", department: "Valle del Cauca", lat: 3.8801, lng: -77.0311,
    depts: ["Valle del Cauca", "Cauca", "Nariño", "Chocó"],
    phone: "602 241 0000", emergency: "146", role: "Control marítimo — Pacífico colombiano",
    website: "https://www.armada.mil.co",
  },
  {
    id: "nav_sur", name: "Fuerza Naval del Sur", shortName: "FN Sur", type: "armada", division: "Armada",
    city: "Puerto Leguizamo", department: "Putumayo", lat: 0.1876, lng: -74.7805,
    depts: ["Putumayo", "Caquetá", "Amazonas"],
    phone: "608 429 7000", emergency: "146", role: "Control fluvial — ríos Amazonía",
    website: "https://www.armada.mil.co",
  },
  {
    id: "nav_oriente", name: "Fuerza Naval del Oriente", shortName: "FN Oriente", type: "armada", division: "Armada",
    city: "Arauca", department: "Arauca", lat: 7.0897, lng: -70.7619,
    depts: ["Arauca", "Casanare", "Vichada", "Guainía"],
    phone: "607 885 7200", emergency: "146", role: "Control fluvial — ríos Orinoquía",
    website: "https://www.armada.mil.co",
  },
  {
    id: "nav_arc_bolivar", name: "Base Naval ARC Bolívar", shortName: "BN ARC Bolívar", type: "armada", division: "FN Caribe",
    city: "Cartagena", department: "Bolívar", lat: 10.4100, lng: -75.5400,
    depts: ["Bolívar"],
    phone: "605 665 1000", emergency: "146", role: "Base principal — Caribe",
  },
  {
    id: "nav_arc_malaga", name: "Base Naval ARC Málaga", shortName: "BN ARC Málaga", type: "armada", division: "FN Pacífico",
    city: "Bahía Málaga", department: "Valle del Cauca", lat: 3.9833, lng: -77.3000,
    depts: ["Valle del Cauca"],
    phone: "602 241 1000", emergency: "146", role: "Base principal — Pacífico",
  },
  /* ── FUERZA AÉREA COLOMBIANA ─────────────────────────────── */
  {
    id: "fac_cacom1", name: "Comando Aéreo de Combate No. 1 (CACOM 1)", shortName: "CACOM 1", type: "fuerza_aerea", division: "FAC",
    city: "Madrid", department: "Cundinamarca", lat: 4.7300, lng: -74.2700,
    depts: ["Cundinamarca", "Bogotá D.C.", "Boyacá", "Tolima"],
    phone: "601 829 1000", emergency: "152", role: "Combate aéreo — Centro del país",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom2", name: "Comando Aéreo de Combate No. 2 (CACOM 2)", shortName: "CACOM 2", type: "fuerza_aerea", division: "FAC",
    city: "Barranquilla", department: "Atlántico", lat: 10.8900, lng: -74.7800,
    depts: ["Atlántico", "Magdalena", "Cesar", "La Guajira", "Bolívar", "Sucre"],
    phone: "605 353 7000", emergency: "152", role: "Combate aéreo — Costa Caribe",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom3", name: "Comando Aéreo de Combate No. 3 (CACOM 3)", shortName: "CACOM 3", type: "fuerza_aerea", division: "FAC",
    city: "Rionegro", department: "Antioquia", lat: 6.1500, lng: -75.3700,
    depts: ["Antioquia", "Chocó", "Córdoba"],
    phone: "604 569 7000", emergency: "152", role: "Combate aéreo — Noroccidente",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom4", name: "Comando Aéreo de Combate No. 4 (CACOM 4)", shortName: "CACOM 4", type: "fuerza_aerea", division: "FAC",
    city: "Melgar", department: "Tolima", lat: 4.2025, lng: -74.6383,
    depts: ["Tolima", "Meta", "Cundinamarca Sur"],
    phone: "608 247 7000", emergency: "152", role: "Combate aéreo — Centro y Llanos",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom5", name: "Comando Aéreo de Combate No. 5 (CACOM 5)", shortName: "CACOM 5", type: "fuerza_aerea", division: "FAC",
    city: "Yopal", department: "Casanare", lat: 5.3200, lng: -72.3800,
    depts: ["Casanare", "Arauca", "Vichada"],
    phone: "608 635 7000", emergency: "152", role: "Combate aéreo — Llanos Orientales",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom6", name: "Comando Aéreo de Combate No. 6 (CACOM 6)", shortName: "CACOM 6", type: "fuerza_aerea", division: "FAC",
    city: "Tres Esquinas", department: "Caquetá", lat: 0.7214, lng: -75.2553,
    depts: ["Caquetá", "Putumayo", "Amazonas"],
    phone: "608 434 7000", emergency: "152", role: "Combate aéreo — Amazonía",
    website: "https://www.fac.mil.co",
  },
  {
    id: "fac_cacom7", name: "Comando Aéreo de Combate No. 7 (CACOM 7)", shortName: "CACOM 7", type: "fuerza_aerea", division: "FAC",
    city: "Malambo", department: "Atlántico", lat: 10.8600, lng: -74.7700,
    depts: ["Atlántico", "Córdoba", "Sucre"],
    phone: "605 353 9000", emergency: "152", role: "Apoyo aéreo — Caribe occidente",
    website: "https://www.fac.mil.co",
  },
  /* ── POLICÍA NACIONAL — COMANDOS REGIONALES ──────────────── */
  {
    id: "pol_bogota", name: "Policía Metropolitana de Bogotá", shortName: "MEBOG", type: "policia", division: "Región 1",
    city: "Bogotá D.C.", department: "Bogotá D.C.", lat: 4.7109, lng: -74.0721,
    depts: ["Bogotá D.C.", "Cundinamarca"],
    phone: "601 315 9090", emergency: "123", role: "Control territorial — Capital y Cundinamarca",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_medellin", name: "Policía Metropolitana de Medellín", shortName: "MEAME", type: "policia", division: "Región 7",
    city: "Medellín", department: "Antioquia", lat: 6.2442, lng: -75.5812,
    depts: ["Antioquia"],
    phone: "604 385 9090", emergency: "123", role: "Control territorial — Antioquia",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_cali", name: "Policía Metropolitana de Cali", shortName: "MECAL", type: "policia", division: "Región 3",
    city: "Cali", department: "Valle del Cauca", lat: 3.4516, lng: -76.5320,
    depts: ["Valle del Cauca"],
    phone: "602 886 9090", emergency: "123", role: "Control territorial — Valle del Cauca",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_barranquilla", name: "Policía Metropolitana de Barranquilla", shortName: "MEBAR", type: "policia", division: "Región 4",
    city: "Barranquilla", department: "Atlántico", lat: 10.9639, lng: -74.7964,
    depts: ["Atlántico"],
    phone: "605 379 9090", emergency: "123", role: "Control territorial — Atlántico y Caribe",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_bucaramanga", name: "Policía Metropolitana de Bucaramanga", shortName: "MEBUC", type: "policia", division: "Región 2",
    city: "Bucaramanga", department: "Santander", lat: 7.1253, lng: -73.1198,
    depts: ["Santander"],
    phone: "607 634 9090", emergency: "123", role: "Control territorial — Santander",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_cartagena", name: "Policía Metropolitana de Cartagena", shortName: "MECAR", type: "policia", division: "Región 4",
    city: "Cartagena", department: "Bolívar", lat: 10.3910, lng: -75.4794,
    depts: ["Bolívar"],
    phone: "605 660 9090", emergency: "123", role: "Control territorial — Bolívar y Caribe",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_cucuta", name: "Policía Metropolitana de Cúcuta", shortName: "MECUC", type: "policia", division: "Región 6",
    city: "Cúcuta", department: "Norte de Santander", lat: 7.8939, lng: -72.5078,
    depts: ["Norte de Santander"],
    phone: "607 577 9090", emergency: "123", role: "Control territorial — Norte de Santander y frontera",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_manizales", name: "Policía Metropolitana de Manizales", shortName: "MEMAN", type: "policia", division: "Región 8",
    city: "Manizales", department: "Caldas", lat: 5.0703, lng: -75.5138,
    depts: ["Caldas", "Risaralda", "Quindío"],
    phone: "606 887 9090", emergency: "123", role: "Control territorial — Eje Cafetero",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_pasto", name: "Policía Metropolitana de Pasto", shortName: "MEPAS", type: "policia", division: "Región 9",
    city: "Pasto", department: "Nariño", lat: 1.2136, lng: -77.2811,
    depts: ["Nariño"],
    phone: "602 729 9090", emergency: "123", role: "Control territorial — Nariño y frontera Ecuador",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_villavicencio", name: "Policía Metropolitana de Villavicencio", shortName: "MEVIL", type: "policia", division: "Región 4",
    city: "Villavicencio", department: "Meta", lat: 4.1533, lng: -73.6371,
    depts: ["Meta"],
    phone: "608 662 9090", emergency: "123", role: "Control territorial — Meta y Llanos",
    website: "https://www.policia.gov.co",
  },
  {
    id: "pol_dijin", name: "Dirección de Investigación Criminal (DIJIN)", shortName: "DIJIN", type: "policia", division: "Nacional",
    city: "Bogotá D.C.", department: "Bogotá D.C.", lat: 4.7109, lng: -74.0421,
    depts: ["Bogotá D.C."],
    phone: "601 315 9090 Ext. 130", emergency: "123", role: "Investigación criminal nacional — apoyo a SIJIN regionales",
    website: "https://www.policia.gov.co/dijin",
  },
  {
    id: "pol_dicar", name: "Dir. de Carabineros y Seguridad Rural (DICAR)", shortName: "DICAR", type: "policia", division: "Nacional",
    city: "Bogotá D.C.", department: "Bogotá D.C.", lat: 4.6900, lng: -74.1100,
    depts: ["Bogotá D.C."],
    phone: "601 315 9090 Ext. 155", emergency: "123", role: "Policía de carreteras — control de vías rurales nacionales",
    website: "https://www.policia.gov.co/dicar",
  },
];

/* Colores y etiquetas por tipo de fuerza */
const BRANCH_META: Record<MilitaryBranch, { color: string; bg: string; icon: string; label: string }> = {
  ejercito:      { color: "#16a34a", bg: "rgba(22,163,74,0.12)",   icon: "⚔️", label: "Ejército" },
  armada:        { color: "#0ea5e9", bg: "rgba(14,165,233,0.12)",  icon: "⚓", label: "Armada" },
  fuerza_aerea:  { color: "#6366f1", bg: "rgba(99,102,241,0.12)",  icon: "✈️", label: "Fuerza Aérea" },
  policia:       { color: "#1d4ed8", bg: "rgba(29,78,216,0.12)",   icon: "🚔", label: "Policía" },
};

/* ════════ MAIN COMPONENT ════════ */
interface Props { dark?: boolean; userBlockades?: Blockade[]; pirataMap?: Record<string, number>; corridorDepts?: string[] }

const MAP_LAYERS: ReadonlyArray<{
  id: "oscuro" | "satelite" | "calles" | "topografico" | "claro";
  label: string;
  icon: string;
  url: string;
  labelsUrl?: string;
  attr: string;
}> = [
  {
    id: "oscuro",
    label: "Oscuro",
    icon: "🌑",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    labelsUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    attr: "&copy; Esri, HERE, Garmin, OpenStreetMap",
  },
  {
    id: "satelite",
    label: "Satélite",
    icon: "🛰️",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attr: "&copy; Esri, Maxar, Earthstar Geographics",
  },
  {
    id: "calles",
    label: "Calles",
    icon: "🗺️",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attr: "&copy; <a href='https://openstreetmap.org'>OpenStreetMap</a>",
  },
  {
    id: "topografico",
    label: "Topográfico",
    icon: "⛰️",
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attr: "&copy; OpenTopoMap",
  },
  {
    id: "claro",
    label: "Claro",
    icon: "☀️",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    labelsUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    attr: "&copy; Esri, HERE, Garmin, OpenStreetMap",
  },
];
type MapLayerId = typeof MAP_LAYERS[number]["id"];

export function RouteMapBuilder({ dark = true, userBlockades = [], pirataMap = {}, corridorDepts = [] }: Props) {
  const textMain  = dark ? "#e2eaf4" : "#1a2a3a";
  const textMuted = dark ? E.textDim : "#64748b";
  const borderC   = dark ? E.border  : "rgba(0,0,0,0.07)";
  const panelBg   = dark ? E.panel   : "#ffffff";
  const cardBg    = dark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.02)";

  const [mapLayerId, setMapLayerId] = useState<MapLayerId>("oscuro");
  const activeLayer = MAP_LAYERS.find(l => l.id === mapLayerId) ?? MAP_LAYERS[0];

  /* ─ State ─ */
  const [origin, setOrigin] = useState<WP | null>(null);
  const [dest,   setDest]   = useState<WP | null>(null);
  const [vias,   setVias]   = useState<WP[]>([]);

  const [originText, setOriginText] = useState("");
  const [destText,   setDestText]   = useState("");
  const [viaTexts,   setViaTexts]   = useState<string[]>([]);

  const [mapClickMode, setMapClickMode] = useState<"origin" | "dest" | "via" | null>(null);
  const [flyTarget, setFlyTarget] = useState<{lat:number;lng:number}|null>(null);

  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [routeDepts,  setRouteDepts]  = useState<string[]>([]);
  const [routing,     setRouting]     = useState(false);
  const [geocoding,   setGeocoding]   = useState(false);
  const [routeError,  setRouteError]  = useState("");

  const [phase, setPhase] = useState<"setup" | "result">("setup");

  /* ─ Overlay layer toggles ─ */
  const [showPeajes,         setShowPeajes]         = useState(false);
  const [showBasculas,       setShowBasculas]        = useState(false);
  const [showBlockadesOnMap, setShowBlockadesOnMap]  = useState(true);
  const [showPolicia,        setShowPolicia]         = useState(false);
  const [showInvias,         setShowInvias]          = useState(false);
  const [showMilitary,       setShowMilitary]        = useState(false);
  const [militaryFilter,     setMilitaryFilter]      = useState<MilitaryBranch | "all">("all");

  /* ─ Real-time official closure data ─ */
  const { data: roadData }  = useRoadConditions();
  const { data: inviasData } = useInviasClosures();
  const policiaConditions = roadData?.conditions ?? [];
  const inviasClosures    = inviasData?.closures ?? [];

  /* ─ Custom overlay icons ─ */
  const peajeIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="background:#f59e0b;border:2px solid #92400e;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,0.5);cursor:pointer">💲</div>`,
    iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -14],
  }), []);
  const basculaIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="background:#8b5cf6;border:2px solid #4c1d95;border-radius:4px;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,0.5);cursor:pointer">⚖</div>`,
    iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -14],
  }), []);
  const blockadeIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="background:#ef4444;border:2px solid #7f1d1d;border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:13px;box-shadow:0 2px 8px rgba(239,68,68,0.6);animation:pulse 1.5s infinite;cursor:pointer">🚨</div>`,
    iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -16],
  }), []);
  const policiaIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="background:#1d4ed8;border:2px solid #1e3a8a;border-radius:6px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 8px rgba(29,78,216,0.6);cursor:pointer">🚔</div>`,
    iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -15],
  }), []);
  const inviasIcon = useMemo(() => L.divIcon({
    className: "",
    html: `<div style="background:#d97706;border:2px solid #92400e;border-radius:4px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 8px rgba(217,119,6,0.6);cursor:pointer">🏗</div>`,
    iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -15],
  }), []);

  /* Military icons per branch */
  const militaryIcons = useMemo(() => ({
    ejercito:     L.divIcon({ className: "", html: `<div style="background:#15803d;border:2px solid #14532d;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 10px rgba(21,128,61,0.7);cursor:pointer">⚔️</div>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -18] }),
    armada:       L.divIcon({ className: "", html: `<div style="background:#0369a1;border:2px solid #0c4a6e;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 10px rgba(3,105,161,0.7);cursor:pointer">⚓</div>`,  iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -18] }),
    fuerza_aerea: L.divIcon({ className: "", html: `<div style="background:#4f46e5;border:2px solid #3730a3;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 10px rgba(79,70,229,0.7);cursor:pointer">✈️</div>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -18] }),
    policia:      L.divIcon({ className: "", html: `<div style="background:#1e40af;border:2px solid #1e3a8a;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 10px rgba(30,64,175,0.7);cursor:pointer">🛡️</div>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -18] }),
  }), []);

  /* ─ Blockades on this route (uses routeDepts to avoid ordering deps) ─
     Priority:
     1. If route drawn → show blockades matching drawn route departments
     2. If corridor selected (corridorDepts) → show blockades for that corridor
     3. No route, no corridor → show ALL active/intermittent blockades on map
  ─────────────────────────────────────────────────────────────────────── */
  const routeBlockades = useMemo(() => {
    if (!showBlockadesOnMap) return [];
    const activeSrc = userBlockades.filter(b => b.status === "activo" || b.status === "intermitente");
    // Case 1: user has drawn a route
    if (routeDepts.length > 0) {
      const canon = routeDepts.map(d => canonicalize(d)).filter(d => d in ARMED);
      if (canon.length === 0) return activeSrc;
      return activeSrc.filter(b => {
        const bd = canonicalize(b.department ?? "");
        return canon.some(d => d.toLowerCase().includes(bd.toLowerCase().slice(0,5)) || bd.toLowerCase().includes(d.toLowerCase().slice(0,5)));
      });
    }
    // Case 2: corridor selected but no route drawn → filter by corridor departments
    if (corridorDepts.length > 0) {
      const canon = corridorDepts.map(d => canonicalize(d)).filter(d => d in ARMED);
      return activeSrc.filter(b => {
        const bd = canonicalize(b.department ?? "");
        return canon.some(d => d.toLowerCase().includes(bd.toLowerCase().slice(0,5)) || bd.toLowerCase().includes(d.toLowerCase().slice(0,5)));
      });
    }
    // Case 3: show all active blockades
    return activeSrc;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBlockadesOnMap, userBlockades, routeDepts.join(","), corridorDepts.join(",")]);

  /* ─ All waypoints in order (only ones with valid coords) ─ */
  const allWPs = (): WP[] => {
    const arr: WP[] = [];
    if (origin) arr.push(origin);
    vias.filter(v => v.lat !== 0 || v.lng !== 0).forEach(v => arr.push(v));
    if (dest) arr.push(dest);
    return arr;
  };

  // Can generate if we have origin + at least one other point (via or dest)
  const validVias = vias.filter(v => v.lat !== 0 || v.lng !== 0);
  const canGenerate = !!origin && (!!dest || validVias.length >= 1);

  /* ─ Refs so the stable MapClick handler always sees latest state ─ */
  const mapClickModeRef = useRef(mapClickMode);
  const originRef       = useRef(origin);
  const destRef         = useRef(dest);
  const viasRef         = useRef(vias);
  const leafletMapRef   = useRef<L.Map | null>(null); // captured by MapRefCapture
  mapClickModeRef.current = mapClickMode;
  originRef.current       = origin;
  destRef.current         = dest;
  viasRef.current         = vias;

  /* ─ Map click ─────────────────────────────────────────────────────
     Smart behaviour:
       • If a 📍 mode is active → use it
       • Otherwise: 1st click = origin, 2nd click = destination
     The callback is STABLE (empty deps) because it only reads refs.
  ─────────────────────────────────────────────────────────────────── */
  const handleMapClick = useCallback((lat: number, lng: number) => {
    const short = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const mode  = mapClickModeRef.current;

    if (mode === "origin") {
      setOrigin({ lat, lng, name: short, type: "origin" });
      setOriginText(short);
      setMapClickMode(null);
      setRouteResult(null); setRouteDepts([]); setPhase("setup");
      return;
    }
    if (mode === "dest") {
      setDest({ lat, lng, name: short, type: "dest" });
      setDestText(short);
      setMapClickMode(null);
      setRouteResult(null); setRouteDepts([]); setPhase("setup");
      return;
    }
    if (mode === "via") {
      const wp: WP = { lat, lng, name: short, type: "via" };
      setVias(prev => {
        const idx = prev.findIndex(v => v.lat === 0 && v.lng === 0);
        if (idx >= 0) { const c=[...prev]; c[idx]=wp; return c; }
        return [...prev, wp];
      });
      setViaTexts(prev => {
        const idx = viasRef.current.findIndex(v => v.lat === 0 && v.lng === 0);
        if (idx >= 0) { const c=[...prev]; c[idx]=short; return c; }
        return [...prev, short];
      });
      setMapClickMode(null);
      setRouteResult(null); setRouteDepts([]); setPhase("setup");
      return;
    }

    /* ── Auto mode: no button pressed ────────────────────────────────
       1st click  → origin
       All subsequent clicks → add via points (unlimited waypoints)
       When "Generar Ruta" is pressed, the LAST valid via becomes dest.
    ─────────────────────────────────────────────────────────────────── */
    if (!originRef.current) {
      setOrigin({ lat, lng, name: short, type: "origin" });
      setOriginText(short);
      setRouteResult(null); setRouteDepts([]); setPhase("setup");
    } else {
      // Add as a new via waypoint
      const wp: WP = { lat, lng, name: short, type: "via" };
      setVias(prev => [...prev, wp]);
      setViaTexts(prev => [...prev, short]);
      setRouteResult(null); setRouteDepts([]); setPhase("setup");
    }
  }, []); // stable — reads only refs

  /* ─ Nominatim select ─ */
  const selectNom = (r: NomResult, kind: "origin" | "dest" | "via", idx?: number) => {
    const lat = parseFloat(r.lat), lng = parseFloat(r.lon);
    const name = r.display_name.split(",").slice(0,2).join(", ").trim();
    setFlyTarget({ lat, lng });
    if (kind === "origin") {
      setOrigin({ lat, lng, name, type: "origin" });
      setOriginText(name);
    } else if (kind === "dest") {
      setDest({ lat, lng, name, type: "dest" });
      setDestText(name);
    } else if (idx !== undefined) {
      const updated = [...vias];
      updated[idx] = { lat, lng, name, type: "via" };
      setVias(updated);
      const vt = [...viaTexts];
      vt[idx] = name;
      setViaTexts(vt);
    }
    setPhase("setup");
    setRouteResult(null);
    setRouteDepts([]);
  };

  /* ─ Generate route ─ */
  const generateRoute = async () => {
    let effectiveDest = dest;

    // If no explicit destination, promote the last valid via to destination
    if (!effectiveDest && validVias.length >= 1) {
      const lastVia = validVias[validVias.length - 1];
      effectiveDest = { ...lastVia, type: "dest" };
      setDest(effectiveDest);
      setDestText(lastVia.name);
      setVias(prev => prev.filter(v => v !== lastVia));
      setViaTexts(prev => prev.filter((_, i) => vias[i] !== lastVia));
    }

    const wps: WP[] = [];
    if (origin) wps.push(origin);
    vias.filter(v => v.lat !== 0 || v.lng !== 0).forEach(v => {
      if (v !== effectiveDest) wps.push(v);
    });
    if (effectiveDest) wps.push(effectiveDest);

    if (wps.length < 2) return;
    setRouting(true); setRouteError(""); setPhase("result");
    const result = await fetchRoute(wps);
    setRouting(false);
    if (!result) { setRouteError("Error al calcular ruta. Intente nuevamente."); return; }
    setRouteResult(result);

    /* Geocode sample points along the route for risk */
    setGeocoding(true);
    const pts = result.geometry;
    const step = Math.max(1, Math.floor(pts.length / 8));
    const samples = pts.filter((_, i) => i % step === 0).slice(0, 10);
    const raw = await Promise.all(samples.map(([lat, lng]) => getDept(lat, lng)));
    const unique = [...new Set([...raw].filter(Boolean))];
    setRouteDepts(unique);
    setGeocoding(false);
  };

  /* ─ Recalculate route from an explicit list of WPs ─ */
  const recalculateRoute = useCallback(async (wps: WP[]) => {
    if (wps.length < 2) { setRouteResult(null); setRouteDepts([]); setPhase("setup"); return; }
    setRouting(true); setRouteError(""); setPhase("result");
    const result = await fetchRoute(wps);
    setRouting(false);
    if (!result) { setRouteError("Error al recalcular ruta."); return; }
    setRouteResult(result);
    setGeocoding(true);
    const pts = result.geometry;
    const step = Math.max(1, Math.floor(pts.length / 8));
    const samples = pts.filter((_, i) => i % step === 0).slice(0, 10);
    const raw = await Promise.all(samples.map(([lat, lng]) => getDept(lat, lng)));
    setRouteDepts([...new Set([...raw].filter(Boolean))]);
    setGeocoding(false);
  }, []);

  /* ─ Find which segment a click-on-polyline falls in ─
     Returns the index in the vias array where the new WP should be inserted.
     0 = before first via (after origin), vias.length = before dest. */
  const findViaInsertIndex = useCallback((clickLat: number, clickLng: number, wps: WP[], geometry: [number, number][]) => {
    if (wps.length < 2 || geometry.length < 2) return 0;
    // Map each waypoint to its closest geometry-point index
    const wpGeoIdx = wps.map(wp => {
      let minD = Infinity, idx = 0;
      for (let i = 0; i < geometry.length; i++) {
        const d = (geometry[i][0] - wp.lat) ** 2 + (geometry[i][1] - wp.lng) ** 2;
        if (d < minD) { minD = d; idx = i; }
      }
      return idx;
    });
    // Find geometry point closest to the click
    let minDist = Infinity, clickIdx = 0;
    for (let i = 0; i < geometry.length; i++) {
      const d = (geometry[i][0] - clickLat) ** 2 + (geometry[i][1] - clickLng) ** 2;
      if (d < minDist) { minDist = d; clickIdx = i; }
    }
    // Determine which segment (between which two wps) the click falls in
    for (let s = 0; s < wpGeoIdx.length - 1; s++) {
      if (clickIdx >= wpGeoIdx[s] && clickIdx <= wpGeoIdx[s + 1]) return s;
    }
    return wps.length - 2; // fallback: before dest
  }, []);

  /* ─ Click on the route line → insert a new via and recalculate ─ */
  const handlePolylineClick = useCallback((e: { latlng: { lat: number; lng: number } }) => {
    if (!routeResult || routeResult.isEstimated) return;
    const { lat, lng } = e.latlng;
    const name = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const newVia: WP = { lat, lng, name, type: "via" };

    setVias(prevVias => {
      setViaTexts(prevTexts => {
        const insertAt = findViaInsertIndex(lat, lng, [
          ...(originRef.current ? [originRef.current] : []),
          ...prevVias,
          ...(destRef.current ? [destRef.current] : []),
        ], routeResult.geometry);
        const newVias = [...prevVias];
        newVias.splice(insertAt, 0, newVia);
        const newTexts = [...prevTexts];
        newTexts.splice(insertAt, 0, name);
        // schedule recalculate asynchronously with the updated wps
        const wps: WP[] = [
          ...(originRef.current ? [originRef.current] : []),
          ...newVias,
          ...(destRef.current ? [destRef.current] : []),
        ];
        setTimeout(() => recalculateRoute(wps), 0);
        return newTexts;
      });
      const insertAt = findViaInsertIndex(lat, lng, [
        ...(originRef.current ? [originRef.current] : []),
        ...prevVias,
        ...(destRef.current ? [destRef.current] : []),
      ], routeResult.geometry);
      const newVias = [...prevVias];
      newVias.splice(insertAt, 0, newVia);
      return newVias;
    });
  }, [routeResult, findViaInsertIndex, recalculateRoute]);

  /* Wrapper so MapDragBehavior can call handlePolylineClick with (lat, lng) */
  const handleLineInteract = useCallback((lat: number, lng: number) => {
    handlePolylineClick({ latlng: { lat, lng } });
  }, [handlePolylineClick]);

  /* ─ Clear all ─ */
  const clearAll = () => {
    setOrigin(null); setDest(null); setVias([]);
    setOriginText(""); setDestText(""); setViaTexts([]);
    setRouteResult(null); setRouteDepts([]); setRouteError("");
    setPhase("setup"); setMapClickMode(null);
  };

  /* ─ Risk analysis ─ */
  const canonDepts = routeDepts
    .map(d => canonicalize(d))
    .filter(d => d in ARMED);

  const avgScore = canonDepts.length
    ? Math.round(canonDepts.reduce((s,d) => s + compositeScore(d, pirataMap[normPirataKey(d)] ?? 0), 0) / canonDepts.length)
    : 0;
  const rl = riskLabel(avgScore);
  const maxArmed = canonDepts.length ? Math.max(...canonDepts.map(d => ARMED[d]?.level ?? 0)) : 0;
  const maxNight = canonDepts.length ? Math.max(...canonDepts.map(d => NIGHT_RISK[d] ?? 60)) : 0;
  const totalPirata = canonDepts.reduce((s,d) => s + (pirataMap[normPirataKey(d)] ?? 0), 0);
  const activeBlocks = userBlockades.filter(b =>
    canonDepts.some(d => d.toLowerCase().includes((b.department ?? "").toLowerCase().slice(0,5))) && b.status === "activo"
  );

  /* ─ Filtered Peajes / Básculas for consolidated panels ─ */
  const panelPeajes = canonDepts.length > 0
    ? PEAJES.filter(p => canonDepts.some(d => d.toLowerCase().includes((p.dept ?? "").toLowerCase().slice(0,5)) || (p.dept ?? "").toLowerCase().includes(d.toLowerCase().slice(0,5))))
    : PEAJES;
  const panelBasculas = canonDepts.length > 0
    ? BASCULAS.filter(b => canonDepts.some(d => d.toLowerCase().includes((b.dept ?? "").toLowerCase().slice(0,5)) || (b.dept ?? "").toLowerCase().includes(d.toLowerCase().slice(0,5))))
    : BASCULAS;

  /* ─ Filtered Policía / INVIAS closures for panels and map ─ */
  const matchesDept = (dept: string) =>
    canonDepts.length === 0 || canonDepts.some(d =>
      d.toLowerCase().includes(dept.toLowerCase().slice(0,5)) || dept.toLowerCase().includes(d.toLowerCase().slice(0,5))
    );

  const panelPolicia = policiaConditions.filter(c =>
    (c.conditionCode === "cierre_total" || c.conditionCode === "cierre_parcial" || c.conditionCode === "desvio") &&
    matchesDept(c.department)
  );
  const panelInvias = inviasClosures.filter(c => matchesDept(c.department));

  /* Policía markers with geocoded positions */
  const policiaMarkers = panelPolicia.map(c => ({
    ...c,
    position: geocodeClosure(c.sector + " " + c.via, c.department) as [number, number] | null,
  })).filter(c => c.position !== null) as Array<typeof panelPolicia[0] & { position: [number, number] }>;

  /* INVIAS markers with geocoded positions */
  const inviasMarkers = panelInvias.map(c => ({
    ...c,
    position: geocodeClosure(c.sector + " " + c.municipality + " " + c.via, c.department) as [number, number] | null,
  })).filter(c => c.position !== null) as Array<typeof panelInvias[0] & { position: [number, number] }>;

  /* Military units — filter by branch and by route departments (if route drawn) */
  const panelMilitary = MILITARY_UNITS.filter(u => {
    const branchOk = militaryFilter === "all" || u.type === militaryFilter;
    if (!branchOk) return false;
    if (canonDepts.length === 0) return true;
    return u.depts.some(d => canonDepts.some(cd =>
      d.toLowerCase().includes(cd.toLowerCase().slice(0, 5)) ||
      cd.toLowerCase().includes(d.toLowerCase().slice(0, 5))
    ));
  });

  /* Sort by proximity to route origin when a route is drawn */
  const sortedMilitary = canonDepts.length > 0 && origin
    ? [...panelMilitary].sort((a, b) => {
        const distA = Math.sqrt(Math.pow(a.lat - origin.lat, 2) + Math.pow(a.lng - origin.lng, 2));
        const distB = Math.sqrt(Math.pow(b.lat - origin.lat, 2) + Math.pow(b.lng - origin.lng, 2));
        return distA - distB;
      })
    : panelMilitary;

  const recs: string[] = [];
  if (activeBlocks.length > 0) recs.push(`🚨 ${activeBlocks.length} BLOQUEO(S) ACTIVO(S) en departamentos de esta ruta`);
  if (maxNight >= 75) recs.push("⛔ Evitar tránsito entre 10 PM y 5 AM — alta incidencia nocturna");
  else if (maxNight >= 60) recs.push("⚠ Reducir velocidad y mantener comunicación en horario nocturno");
  if (maxArmed >= 3) recs.push("🚨 Coordinar con Policía Nacional antes de salir — alta presencia armada");
  else if (maxArmed === 2) recs.push("📋 Registrar despacho en Policía de Carreteras (DIJIN) antes de salir");
  if (totalPirata >= 30) recs.push("🛡 Considerar escolta de seguridad para cargas de valor");
  if (totalPirata >= 10) recs.push("📡 Activar GPS con reporte en tiempo real desde centro de control");
  if (recs.length === 0 && canonDepts.length > 0) recs.push("✅ Ruta de bajo riesgo. Mantener protocolos estándar de seguridad");

  /* ─ Route color by risk ─ */
  const routeColor = canonDepts.length === 0 ? E.cyan
    : avgScore < 20 ? E.emerald
    : avgScore < 45 ? E.amber
    : avgScore < 70 ? E.orange
    : E.red;

  /* ─ Map click mode banner ─ */
  const modeLabel: Record<string, string> = {
    origin: "Haga clic en el mapa para marcar el ORIGEN",
    dest:   "Haga clic en el mapa para marcar el DESTINO",
    via:    "Haga clic en el mapa para agregar PARADA INTERMEDIA",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>

      {/* ── TOP PANEL: route inputs ── */}
      <div style={{ background: panelBg, border: `1px solid ${borderC}`, borderRadius: "14px" }}>

        {/* Header */}
        <div style={{ padding: "12px 16px 0", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: "11px", fontWeight: 700, color: textMain, letterSpacing: "0.04em" }}>
            🗺️ Planificador de Ruta SafeNode
          </div>
          {(origin || dest) && (
            <button onClick={clearAll} style={{
              fontSize: "10px", color: E.red, background: "rgba(239,68,68,0.1)",
              border: "1px solid rgba(239,68,68,0.25)", borderRadius: "6px",
              padding: "3px 10px", cursor: "pointer",
            }}>
              Limpiar todo
            </button>
          )}
        </div>

        {/* Inputs */}
        <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>

          {/* Origin */}
          <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
            <div style={{ flex: 1 }}>
              <SearchInput
                label="Origen" icon="🟢" value={originText} color={E.emerald}
                onChange={setOriginText} placeholder="Ciudad, municipio o dirección..."
                onSelect={r => selectNom(r, "origin")} onClear={() => { setOrigin(null); setOriginText(""); setRouteResult(null); setPhase("setup"); }}
                dark={dark} locked={!!origin}
              />
            </div>
            <button
              title="Marcar origen en el mapa"
              onClick={() => setMapClickMode(m => m === "origin" ? null : "origin")}
              style={{
                flexShrink: 0, width: 34, height: 34, borderRadius: "8px", cursor: "pointer",
                background: mapClickMode === "origin" ? `${E.emerald}22` : cardBg,
                border: `1px solid ${mapClickMode === "origin" ? E.emerald : borderC}`,
                color: mapClickMode === "origin" ? E.emerald : textMuted, fontSize: "14px",
                display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.2s",
              }}>
              📍
            </button>
          </div>

          {/* Via points */}
          {vias.map((v, i) => (
            <div key={i} style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
              <div style={{ flex: 1 }}>
                <SearchInput
                  label={`Parada ${i + 1}`} icon="🟡" value={viaTexts[i] ?? ""} color={E.amber}
                  onChange={t => { const vt=[...viaTexts]; vt[i]=t; setViaTexts(vt); }}
                  placeholder="Ciudad o punto intermedio..."
                  onSelect={r => selectNom(r, "via", i)}
                  onClear={() => { setVias(vias.filter((_,j)=>j!==i)); setViaTexts(viaTexts.filter((_,j)=>j!==i)); setRouteResult(null); setPhase("setup"); }}
                  dark={dark} locked={!!v.name && v.name===viaTexts[i]}
                />
              </div>
              <button onClick={() => { setVias(vias.filter((_,j)=>j!==i)); setViaTexts(viaTexts.filter((_,j)=>j!==i)); }}
                style={{ flexShrink:0, width:34, height:34, borderRadius:"8px", cursor:"pointer", background:cardBg, border:`1px solid ${borderC}`, color:E.red, fontSize:"16px", display:"flex", alignItems:"center", justifyContent:"center" }}>
                ×
              </button>
            </div>
          ))}

          {/* Destination */}
          <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
            <div style={{ flex: 1 }}>
              <SearchInput
                label={`Destino${!dest && validVias.length > 0 ? " (auto = último punto)" : ""}`} icon="🔴" value={destText} color="#ff4757"
                onChange={setDestText} placeholder="Ciudad, municipio o dirección..."
                onSelect={r => selectNom(r, "dest")} onClear={() => { setDest(null); setDestText(""); setRouteResult(null); setPhase("setup"); }}
                dark={dark} locked={!!dest}
              />
            </div>
            <button
              title="Marcar destino en el mapa"
              onClick={() => setMapClickMode(m => m === "dest" ? null : "dest")}
              style={{
                flexShrink: 0, width: 34, height: 34, borderRadius: "8px", cursor: "pointer",
                background: mapClickMode === "dest" ? "rgba(255,71,87,0.15)" : cardBg,
                border: `1px solid ${mapClickMode === "dest" ? "#ff4757" : borderC}`,
                color: mapClickMode === "dest" ? "#ff4757" : textMuted, fontSize: "14px",
                display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.2s",
              }}>
              📍
            </button>
          </div>

          {/* Controls row */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "2px" }}>
            <button
              onClick={() => { setVias(v=>[...v,{lat:0,lng:0,name:"",type:"via"}]); setViaTexts(t=>[...t,""]); }}
              style={{
                fontSize: "10px", color: E.amber, background: "rgba(245,158,11,0.08)",
                border: "1px solid rgba(245,158,11,0.25)", borderRadius: "6px",
                padding: "5px 12px", cursor: "pointer", display: "flex", alignItems: "center", gap: "5px",
              }}>
              ＋ Ciudad intermedia
            </button>

            <button
              onClick={() => setMapClickMode(m => m === "dest" ? null : "dest")}
              style={{
                fontSize: "10px",
                color: mapClickMode === "dest" ? "#fff" : "#ff4757",
                background: mapClickMode === "dest" ? "rgba(255,71,87,0.25)" : "rgba(255,71,87,0.08)",
                border: `1px solid ${mapClickMode === "dest" ? "#ff4757" : "rgba(255,71,87,0.35)"}`,
                borderRadius: "6px", padding: "5px 12px", cursor: "pointer",
                display: "flex", alignItems: "center", gap: "5px", transition: "all 0.2s",
              }}>
              {mapClickMode === "dest" ? "🎯 Clic en mapa → DESTINO" : "🔴 Ciudad Final (B)"}
            </button>

            <button
              onClick={generateRoute}
              disabled={!canGenerate || routing}
              style={{
                flex: 1, fontSize: "12px", fontWeight: 700,
                color: canGenerate && !routing ? "#fff" : textMuted,
                background: canGenerate && !routing
                  ? `linear-gradient(135deg, ${E.cyan}, #0080ff)`
                  : cardBg,
                border: `1px solid ${canGenerate && !routing ? "transparent" : borderC}`,
                borderRadius: "8px", padding: "8px 16px", cursor: canGenerate && !routing ? "pointer" : "not-allowed",
                transition: "all 0.2s", letterSpacing: "0.04em",
                boxShadow: canGenerate && !routing ? "0 2px 12px rgba(0,212,255,0.25)" : "none",
              }}>
              {routing ? "⟳  Calculando ruta…" : "🗺️  Generar Ruta"}
            </button>
          </div>
        </div>
      </div>

      {/* ── MAP STATE BANNER ── */}
      {mapClickMode ? (
        <div style={{
          background: "rgba(0,212,255,0.08)", border: "1px solid rgba(0,212,255,0.3)",
          borderRadius: "10px", padding: "10px 14px", fontSize: "11px", fontWeight: 600,
          color: E.cyan, display: "flex", alignItems: "center", gap: "10px",
        }}>
          <span style={{ fontSize: "18px" }}>📍</span>
          {modeLabel[mapClickMode]}
          <button onClick={() => setMapClickMode(null)}
            style={{ marginLeft: "auto", fontSize: "10px", color: textMuted, background: "transparent", border: "none", cursor: "pointer" }}>
            Cancelar
          </button>
        </div>
      ) : (
        <div style={{
          background: origin ? "rgba(16,185,129,0.07)" : "rgba(0,212,255,0.05)",
          border: `1px solid ${origin ? "rgba(16,185,129,0.25)" : "rgba(0,212,255,0.15)"}`,
          borderRadius: "10px", padding: "8px 14px", fontSize: "11px",
          color: origin ? E.emerald : E.cyan, display: "flex", alignItems: "center", gap: "8px",
        }}>
          <span>{mapClickMode === "dest" ? "🎯" : "👆"}</span>
          {mapClickMode === "dest"
            ? "Haga clic en el mapa para fijar el DESTINO FINAL (B)"
            : !origin
              ? "Haga clic en el mapa para fijar el ORIGEN (A)"
              : `Clic → agrega parada intermedia · Use "Ciudad Final (B)" para fijar el destino`
          }
          {origin && mapClickMode !== "dest" && (
            <span style={{ marginLeft: "auto", fontSize: "10px", color: textMuted }}>
              {validVias.length + (dest ? 1 : 0)} punto{validVias.length + (dest ? 1 : 0) !== 1 ? "s" : ""} agregado{validVias.length + (dest ? 1 : 0) !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      )}

      {/* ── ROUTE ERROR ── */}
      {routeError && (
        <div style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.25)", borderRadius: "10px", padding: "10px 14px", fontSize: "11px", color: E.red }}>
          ⚠ {routeError}
        </div>
      )}

      {/* ── MAP ── */}
      <div style={{ borderRadius: "14px", overflow: "hidden", border: `1px solid ${borderC}`, height: "460px", position: "relative" }}>

        {/* ── Layer selector (bottom-left overlay) ── */}
        <div style={{
          position: "absolute", bottom: 10, left: 10, zIndex: 1000,
          display: "flex", flexDirection: "column", gap: "3px",
          background: dark ? "rgba(7,12,21,0.90)" : "rgba(255,255,255,0.93)",
          border: `1px solid ${borderC}`, borderRadius: "10px", padding: "6px 8px",
          backdropFilter: "blur(6px)", boxShadow: "0 4px 16px rgba(0,0,0,0.35)",
          maxHeight: "430px", overflowY: "auto",
        }}>
          {/* Base tiles */}
          <div style={{ fontSize: "8px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "2px" }}>Fondo</div>
          {MAP_LAYERS.map(layer => (
            <button
              key={layer.id}
              onClick={() => setMapLayerId(layer.id)}
              title={layer.label}
              style={{
                display: "flex", alignItems: "center", gap: "5px", cursor: "pointer",
                background: mapLayerId === layer.id ? (dark ? "rgba(0,212,255,0.15)" : "rgba(0,100,200,0.1)") : "transparent",
                border: mapLayerId === layer.id ? `1px solid ${E.cyan}` : "1px solid transparent",
                borderRadius: "6px", padding: "3px 7px",
                fontSize: "10px", fontWeight: mapLayerId === layer.id ? 700 : 400,
                color: mapLayerId === layer.id ? E.cyan : textMuted,
                transition: "all 0.15s", whiteSpace: "nowrap",
              }}
            >
              <span>{layer.icon}</span><span>{layer.label}</span>
            </button>
          ))}

          {/* Divider */}
          <div style={{ height: "1px", background: borderC, margin: "3px 0" }} />

          {/* Overlay layers */}
          <div style={{ fontSize: "8px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "2px" }}>Capas</div>
          {[
            { id: "peajes",   label: "Peajes",    icon: "💲", active: showPeajes,         set: setShowPeajes,         color: E.amber,   badge: null },
            { id: "basculas", label: "Básculas",  icon: "⚖", active: showBasculas,        set: setShowBasculas,       color: "#8b5cf6", badge: null },
            { id: "cierres",  label: "Cierres",   icon: "🚨", active: showBlockadesOnMap,  set: setShowBlockadesOnMap, color: E.red,     badge: routeBlockades.length || null },
            { id: "policia",  label: "Policía",   icon: "🚔", active: showPolicia,         set: setShowPolicia,        color: "#3b82f6", badge: panelPolicia.length || null },
            { id: "invias",   label: "INVIAS",    icon: "🏗", active: showInvias,          set: setShowInvias,         color: "#f97316", badge: panelInvias.length || null },
            { id: "military", label: "Militares", icon: "🪖", active: showMilitary,        set: setShowMilitary,       color: "#16a34a", badge: sortedMilitary.length || null },
          ].map(ov => (
            <button
              key={ov.id}
              onClick={() => ov.set(!ov.active)}
              style={{
                display: "flex", alignItems: "center", gap: "5px", cursor: "pointer",
                background: ov.active ? `${ov.color}22` : "transparent",
                border: ov.active ? `1px solid ${ov.color}` : "1px solid transparent",
                borderRadius: "6px", padding: "3px 7px",
                fontSize: "10px", fontWeight: ov.active ? 700 : 400,
                color: ov.active ? ov.color : textMuted,
                transition: "all 0.15s", whiteSpace: "nowrap",
              }}
            >
              <span>{ov.icon}</span>
              <span style={{ flex: 1 }}>{ov.label}</span>
              {ov.badge !== null && (
                <span style={{ fontSize: "8px", fontWeight: 800, background: `${ov.color}33`, color: ov.color, borderRadius: "6px", padding: "1px 4px", minWidth: "14px", textAlign: "center" }}>
                  {ov.badge}
                </span>
              )}
            </button>
          ))}

          {/* Military branch sub-filter strip */}
          {showMilitary && (
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginTop: "2px", padding: "4px 6px", background: "rgba(22,163,74,0.06)", borderRadius: "6px", border: "1px solid rgba(22,163,74,0.2)" }}>
              <div style={{ fontSize: "8px", fontWeight: 700, color: "#16a34a", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "2px" }}>Filtrar fuerza</div>
              {([["all","Todas","🪖","#64748b"],["ejercito","Ejército","⚔️","#16a34a"],["armada","Armada","⚓","#0ea5e9"],["fuerza_aerea","Fuerza Aérea","✈️","#6366f1"],["policia","Policía","🛡️","#1d4ed8"]] as const).map(([val, label, icon, col]) => (
                <button key={val} onClick={() => setMilitaryFilter(val as MilitaryBranch | "all")}
                  style={{ display: "flex", alignItems: "center", gap: "4px", background: militaryFilter === val ? `${col}22` : "transparent", border: militaryFilter === val ? `1px solid ${col}` : "1px solid transparent", borderRadius: "5px", padding: "2px 6px", cursor: "pointer", color: militaryFilter === val ? col : textMuted, fontSize: "9px", fontWeight: militaryFilter === val ? 700 : 400, transition: "all 0.12s" }}>
                  <span style={{ fontSize: "10px" }}>{icon}</span><span>{label}</span>
                  <span style={{ marginLeft: "auto", fontSize: "8px", fontWeight: 800, background: `${col}22`, color: col, borderRadius: "4px", padding: "1px 4px" }}>
                    {val === "all" ? MILITARY_UNITS.length : MILITARY_UNITS.filter(u => u.type === val).length}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Divider */}
          <div style={{ height: "1px", background: borderC, margin: "3px 0" }} />

          {/* MNVCC link */}
          <a
            href="https://sig.policia.gov.co/MNVCC/"
            target="_blank"
            rel="noopener noreferrer"
            title="Mapa Nacional de Vigilancia Comunitaria por Cuadrantes — Policía Nacional"
            style={{
              display: "flex", alignItems: "center", gap: "5px", textDecoration: "none",
              background: "transparent", border: "1px solid transparent",
              borderRadius: "6px", padding: "3px 7px",
              fontSize: "10px", color: textMuted, whiteSpace: "nowrap",
              transition: "all 0.15s",
            }}
            onMouseEnter={e => { e.currentTarget.style.background = "rgba(0,212,255,0.08)"; e.currentTarget.style.color = E.cyan; }}
            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = textMuted; }}
          >
            <span>🚔</span><span>Cuadrantes ↗</span>
          </a>
        </div>

        {/* Map legend */}
        {phase === "result" && routeResult && (
          <div style={{
            position: "absolute", top: 10, right: 10, zIndex: 1000,
            background: dark ? "rgba(12,18,32,0.92)" : "rgba(255,255,255,0.92)",
            border: `1px solid ${borderC}`, borderRadius: "10px", padding: "8px 12px",
            backdropFilter: "blur(6px)", boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          }}>
            <div style={{ fontSize: "10px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "5px" }}>Ruta</div>
            <div style={{ fontSize: "13px", fontWeight: 800, color: E.cyan }}>{fmtDist(routeResult.distance)}</div>
            <div style={{ fontSize: "11px", color: textMuted, marginTop: "2px" }}>{fmtTime(routeResult.duration)}</div>
            {canonDepts.length > 0 && (
              <div style={{ marginTop: "6px", paddingTop: "6px", borderTop: `1px solid ${borderC}` }}>
                <div style={{ fontSize: "9px", color: textMuted, marginBottom: "2px" }}>Riesgo compuesto</div>
                <div style={{ fontSize: "12px", fontWeight: 800, color: rl.color }}>{avgScore}/100 — {rl.label}</div>
              </div>
            )}
            {geocoding && <div style={{ fontSize: "9px", color: E.amber, marginTop: "4px" }}>⟳ Analizando riesgo…</div>}
          </div>
        )}

        <MapContainer
          center={[4.5709, -74.2973]}
          zoom={6}
          style={{ width: "100%", height: "100%" }}
          zoomControl
        >
          <MapRefCapture mapRef={leafletMapRef} />
          <MapDragBehavior routeResult={routeResult} onInteract={handleLineInteract} />
          <TileLayer key={activeLayer.id} url={activeLayer.url} attribution={activeLayer.attr} />
          {activeLayer.labelsUrl && (
            <TileLayer key={`${activeLayer.id}-labels`} url={activeLayer.labelsUrl} />
          )}
          <MapClick onAdd={handleMapClick} />
          {flyTarget && <FlyTo lat={flyTarget.lat} lng={flyTarget.lng} />}

          {/* Route polyline */}
          {routeResult && routeResult.geometry.length > 1 && (
            <>
              {!routeResult.isEstimated && (
                <Polyline positions={routeResult.geometry} color="rgba(0,0,0,0.4)" weight={8} opacity={0.5} />
              )}
              <Polyline
                positions={routeResult.geometry}
                color={routeColor}
                weight={routeResult.isEstimated ? 3 : 5}
                opacity={routeResult.isEstimated ? 0.75 : 0.95}
                dashArray={routeResult.isEstimated ? "8, 6" : undefined}
              />
              {/* Invisible wide hit-area for drag/click-to-reshape (MapDragBehavior handles events) */}
              {!routeResult.isEstimated && (
                <Polyline
                  positions={routeResult.geometry}
                  color="transparent"
                  weight={22}
                  opacity={0}
                />
              )}
            </>
          )}

          {/* Markers — role from wp.type, not position */}
          {allWPs().map((wp, i) => {
            const viaIdxInArray = vias.indexOf(wp);
            return (
              <Marker
                key={`${wp.lat}-${wp.lng}-${i}`}
                position={[wp.lat, wp.lng]}
                icon={pinIcon(wp.type, i, false)}
                draggable
                eventHandlers={{
                  dragend: async (e) => {
                    // PreventMapDragOnMarker already re-enables dragging on mouseup;
                    // this is a safety net in case mouseup fired outside the document.
                    leafletMapRef.current?.dragging.enable();
                    const { lat, lng } = e.target.getLatLng();
                    const name = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
                    // Build updated WP list synchronously before state settles
                    const updOrigin = wp.type === "origin" ? { ...wp, lat, lng, name } : originRef.current;
                    const updDest   = wp.type === "dest"   ? { ...wp, lat, lng, name } : destRef.current;
                    const updVias   = viasRef.current.map((v, idx) =>
                      idx === viaIdxInArray ? { ...v, lat, lng, name } : v
                    );
                    if (wp.type === "origin") { setOrigin(updOrigin); setOriginText(name); }
                    else if (wp.type === "dest") { setDest(updDest); setDestText(name); }
                    else if (viaIdxInArray >= 0) {
                      setVias(updVias);
                      setViaTexts(prev => { const c=[...prev]; c[viaIdxInArray]=name; return c; });
                    }
                    // Auto-recalculate route with the new positions
                    const wps: WP[] = [
                      ...(updOrigin ? [updOrigin] : []),
                      ...updVias.filter(v => v.lat !== 0 || v.lng !== 0),
                      ...(updDest ? [updDest] : []),
                    ];
                    await recalculateRoute(wps);
                  }
                }}
              />
            );
          })}

          {/* ── Peajes overlay ── */}
          {showPeajes && PEAJES.map(p => (
            <Marker key={`p-${p.name}`} position={[p.lat, p.lng]} icon={peajeIcon}>
              <Popup>
                <div style={{ minWidth: "180px" }}>
                  <div style={{ fontWeight: 700, fontSize: "13px", marginBottom: "4px" }}>💲 {p.name}</div>
                  <div style={{ fontSize: "11px", color: "#555", marginBottom: "2px" }}>📍 {p.dept}</div>
                  <div style={{ fontSize: "11px", color: "#555", marginBottom: "6px" }}>🛣 {p.via}</div>
                  <div style={{ fontSize: "10px", background: "#fef3c7", borderRadius: "4px", padding: "4px 6px", lineHeight: 1.6 }}>
                    <strong>Tarifas aprox. 2024</strong><br />{p.tarifa.split(" | ").map(t => <span key={t} style={{ display:"block" }}>{t}</span>)}
                  </div>
                  <div style={{ fontSize: "9px", color: "#999", marginTop: "4px" }}>Fuente: INVIAS (ref. tarifaria)</div>
                </div>
              </Popup>
            </Marker>
          ))}

          {/* ── Básculas overlay ── */}
          {showBasculas && BASCULAS.map(b => (
            <Marker key={`bas-${b.name}`} position={[b.lat, b.lng]} icon={basculaIcon}>
              <Popup>
                <div style={{ minWidth: "170px" }}>
                  <div style={{ fontWeight: 700, fontSize: "13px", marginBottom: "4px" }}>⚖ {b.name}</div>
                  <div style={{ fontSize: "11px", color: "#555", marginBottom: "2px" }}>📍 {b.dept}</div>
                  <div style={{ fontSize: "11px", color: "#555", marginBottom: "2px" }}>🛣 {b.via}</div>
                  <div style={{ fontSize: "11px", background: "#ede9fe", borderRadius: "4px", padding: "3px 6px" }}>
                    <strong>Sentido:</strong> {b.dir}
                  </div>
                  <div style={{ fontSize: "9px", color: "#999", marginTop: "4px" }}>Estación INVIAS de pesaje</div>
                </div>
              </Popup>
            </Marker>
          ))}

          {/* ── Cierres activos sobre la ruta ── */}
          {routeBlockades.map((bl, idx) => {
            /* Prefer precise geocoded coordinates stored in DB; fallback to dept centroid */
            const center: [number, number] | null =
              (bl.lat != null && bl.lng != null)
                ? [bl.lat, bl.lng]
                : (DEPT_CENTROIDS[bl.department ?? ""] ?? null);
            if (!center) return null;
            return (
              <Marker key={`bl-${idx}`} position={center} icon={blockadeIcon}>
                <Popup>
                  <div style={{ minWidth: "200px" }}>
                    <div style={{ fontWeight: 700, fontSize: "13px", color: "#dc2626", marginBottom: "4px" }}>
                      🚨 CIERRE ACTIVO
                    </div>
                    <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Dpto:</strong> {bl.department}</div>
                    <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Corredor:</strong> {bl.corridorId}</div>
                    <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Ubicación:</strong> {bl.location}</div>
                    <div style={{ fontSize: "11px", marginBottom: "4px" }}>
                      <strong>Estado:</strong>{" "}
                      <span style={{ color: bl.status === "activo" ? "#dc2626" : "#d97706" }}>
                        {bl.status === "activo" ? "🔴 Activo" : "🟡 Intermitente"}
                      </span>
                    </div>
                    {bl.cause && <div style={{ fontSize: "10px", background: "#fee2e2", borderRadius: "4px", padding: "3px 6px" }}><strong>Causa:</strong> {bl.cause?.replace("_", " ")}</div>}
                    <div style={{ fontSize: "9px", color: "#999", marginTop: "4px" }}>Fecha: {bl.date}</div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* ── Cierres Policía Nacional ── */}
          {showPolicia && policiaMarkers.map((c, idx) => (
            <Marker key={`pol-${idx}`} position={c.position} icon={policiaIcon}>
              <Popup>
                <div style={{ minWidth: "210px" }}>
                  <div style={{ fontWeight: 700, fontSize: "13px", color: "#1d4ed8", marginBottom: "4px" }}>🚔 Policía Nacional</div>
                  <div style={{ fontSize: "10px", background: c.conditionCode === "cierre_total" ? "#fee2e2" : "#fef3c7", borderRadius: "4px", padding: "2px 6px", marginBottom: "5px", fontWeight: 700 }}>
                    {c.conditionCode === "cierre_total" ? "🔴 CIERRE TOTAL" : c.conditionCode === "cierre_parcial" ? "🟡 CIERRE PARCIAL" : "⚠ DESVÍO"}
                  </div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Vía:</strong> {c.via}</div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Dpto:</strong> {c.department}</div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Sector:</strong> {c.sector}</div>
                  {c.km && <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>KM:</strong> {c.km}</div>}
                  <div style={{ fontSize: "11px", marginBottom: "4px" }}><strong>Razón:</strong> {c.reason}</div>
                  {c.alternativeRoute && c.alternativeRoute !== "Sin información" && (
                    <div style={{ fontSize: "10px", background: "#f0fdf4", borderRadius: "4px", padding: "3px 6px" }}>🔀 Ruta alterna: {c.alternativeRoute}</div>
                  )}
                  <div style={{ fontSize: "9px", color: "#999", marginTop: "4px" }}>
                    📅 {c.startDate}{c.indefinite ? " (Indefinido)" : c.endDate ? ` → ${c.endDate}` : ""}
                  </div>
                  <div style={{ fontSize: "8px", color: "#aaa", marginTop: "2px" }}>Fuente: policia.gov.co/estado-de-las-vias</div>
                </div>
              </Popup>
            </Marker>
          ))}

          {/* ── Cierres INVIAS ── */}
          {showInvias && inviasMarkers.map((c, idx) => (
            <Marker key={`inv-${idx}`} position={c.position} icon={inviasIcon}>
              <Popup>
                <div style={{ minWidth: "210px" }}>
                  <div style={{ fontWeight: 700, fontSize: "13px", color: "#d97706", marginBottom: "4px" }}>🏗 INVIAS</div>
                  <div style={{ fontSize: "10px", background: c.conditionCode === "cierre_total" ? "#fee2e2" : c.conditionCode === "obra" ? "#fef3c7" : "#f0fdf4", borderRadius: "4px", padding: "2px 6px", marginBottom: "5px", fontWeight: 700 }}>
                    {c.conditionCode === "cierre_total" ? "🔴 CIERRE TOTAL" : c.conditionCode === "cierre_parcial" ? "🟡 CIERRE PARCIAL" : c.conditionCode === "obra" ? "🏗 OBRA/MANTENIMIENTO" : c.conditionCode === "derrumbe" ? "⛰ DERRUMBE" : "⚠ OTRO"}
                  </div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Vía:</strong> {c.via}</div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Dpto:</strong> {c.department}</div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Sector:</strong> {c.sector}</div>
                  {c.km && <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>KM:</strong> {c.km}</div>}
                  <div style={{ fontSize: "11px", marginBottom: "4px" }}><strong>Razón:</strong> {c.reason}</div>
                  {c.alternativeRoute && c.alternativeRoute !== "Sin información" && (
                    <div style={{ fontSize: "10px", background: "#f0fdf4", borderRadius: "4px", padding: "3px 6px" }}>🔀 Ruta alterna: {c.alternativeRoute}</div>
                  )}
                  <div style={{ fontSize: "9px", color: "#999", marginTop: "4px" }}>
                    📅 {c.startDate}{c.indefinite ? " (Indefinido)" : c.endDate ? ` → ${c.endDate}` : ""}
                  </div>
                  <div style={{ fontSize: "8px", color: "#aaa", marginTop: "2px" }}>Fuente: invias.gov.co</div>
                </div>
              </Popup>
            </Marker>
          ))}

          {/* ── Unidades Militares ── */}
          {showMilitary && sortedMilitary.map(u => (
            <Marker key={u.id} position={[u.lat, u.lng]} icon={militaryIcons[u.type]}>
              <Popup>
                <div style={{ minWidth: "230px" }}>
                  <div style={{ fontWeight: 800, fontSize: "13px", color: BRANCH_META[u.type].color, marginBottom: "2px" }}>
                    {BRANCH_META[u.type].icon} {u.shortName}
                  </div>
                  <div style={{ fontSize: "10px", color: "#888", marginBottom: "5px" }}>{u.name}</div>
                  <div style={{ fontSize: "10px", background: BRANCH_META[u.type].bg, borderRadius: "4px", padding: "2px 6px", marginBottom: "5px", fontWeight: 700, color: BRANCH_META[u.type].color }}>
                    {BRANCH_META[u.type].label}{u.division ? ` · ${u.division}` : ""}
                  </div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Sede:</strong> {u.city}, {u.department}</div>
                  <div style={{ fontSize: "11px", marginBottom: "2px" }}><strong>Cobertura:</strong> {u.depts.join(", ")}</div>
                  <div style={{ fontSize: "11px", marginBottom: "4px" }}><strong>Misión:</strong> {u.role}</div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <div style={{ fontSize: "10px", background: "#f0fdf4", borderRadius: "4px", padding: "2px 7px" }}>📞 {u.phone}</div>
                    <div style={{ fontSize: "10px", background: "#fef3c7", borderRadius: "4px", padding: "2px 7px", fontWeight: 700 }}>🆘 {u.emergency}</div>
                  </div>
                  {u.website && <div style={{ fontSize: "9px", color: "#aaa", marginTop: "5px" }}>🌐 <a href={u.website} target="_blank" rel="noreferrer" style={{ color: BRANCH_META[u.type].color }}>{u.website.replace("https://","")}</a></div>}
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>

      {/* ── Drag hint ── */}
      <div style={{ fontSize: "9px", color: textMuted, textAlign: "center" }}>
        Clic en el mapa → agrega puntos de ruta · <strong style={{ color: E.cyan, opacity: 0.8 }}>Clic en la línea de ruta → inserta desvío y recalcula</strong> · Arrastra un pin → recalcula automáticamente · Rueda del mouse para zoom
      </div>

      {/* ── CIERRES PANEL ── */}
      {showBlockadesOnMap && (
        <div style={{ background: dark ? "rgba(239,68,68,0.05)" : "#fff5f5", border: `1px solid rgba(239,68,68,0.25)`, borderRadius: "12px", padding: "12px 14px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "10px" }}>
            <span style={{ fontSize: "13px" }}>🚨</span>
            <span style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: E.red }}>
              Cierres Viales Activos{canonDepts.length > 0 ? " — Ruta trazada" : " — Nacional"}
            </span>
            <span style={{ marginLeft: "auto", fontSize: "9px", fontWeight: 700, color: routeBlockades.length > 0 ? E.red : "#10b981", background: routeBlockades.length > 0 ? "rgba(239,68,68,0.12)" : "rgba(16,185,129,0.12)", padding: "2px 8px", borderRadius: "8px" }}>
              {routeBlockades.length} registro{routeBlockades.length !== 1 ? "s" : ""}
            </span>
          </div>
          {routeBlockades.length === 0 ? (
            <div style={{ textAlign: "center", fontSize: "11px", color: textMuted, padding: "12px 0" }}>
              ✅ Sin cierres activos registrados{canonDepts.length > 0 ? " en esta ruta" : ""}.<br />
              <span style={{ fontSize: "10px" }}>El monitor RSS escanea medios colombianos cada 2h automáticamente.</span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {routeBlockades.map((bl, i) => {
                const src = (bl as any).source ?? "manual";
                const exp = (bl as any).expiresAt ? new Date((bl as any).expiresAt) : null;
                const hoursLeft = exp ? Math.max(0, Math.round((exp.getTime() - Date.now()) / 3600000)) : null;
                const srcLabel = src === "news_rss" ? "RSS·Auto" : src === "news_import" ? "IA·URL" : "Operador";
                const srcColor = src === "news_rss" ? E.cyan : src === "news_import" ? "#a78bfa" : textMuted;
                return (
                  <div key={i} style={{ background: dark ? "rgba(239,68,68,0.07)" : "#fff1f1", border: `1px solid rgba(239,68,68,0.2)`, borderRadius: "8px", padding: "8px 10px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                      <span style={{ fontSize: "10px", color: bl.status === "activo" ? E.red : E.amber, fontWeight: 700 }}>
                        {bl.status === "activo" ? "🔴 ACTIVO" : "🟡 INTERMITENTE"}
                      </span>
                      <span style={{ fontSize: "9px", fontWeight: 700, color: textMuted }}>{bl.department}</span>
                      <span style={{ marginLeft: "auto", fontSize: "8px", fontWeight: 700, color: srcColor, background: `${srcColor}15`, padding: "1px 5px", borderRadius: "3px" }}>{srcLabel}</span>
                      {hoursLeft !== null && <span style={{ fontSize: "8px", color: hoursLeft <= 6 ? E.red : hoursLeft <= 24 ? E.amber : "#10b981" }}>⏱{hoursLeft}h</span>}
                    </div>
                    <div style={{ fontSize: "11px", color: dark ? "#e2eaf4" : "#1a2a3a", fontWeight: 600 }}>{bl.location}</div>
                    {bl.cause && <div style={{ fontSize: "10px", color: textMuted, marginTop: "2px" }}>Causa: {bl.cause.replace(/_/g, " ")}</div>}
                    <div style={{ fontSize: "9px", color: textMuted, marginTop: "2px" }}>📅 {bl.date} · Corredor: {bl.corridorId}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── PEAJES PANEL ── */}
      {showPeajes && (
        <div style={{ background: dark ? "rgba(245,158,11,0.05)" : "#fffbeb", border: `1px solid rgba(245,158,11,0.25)`, borderRadius: "12px", padding: "12px 14px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "10px" }}>
            <span style={{ fontSize: "13px" }}>💲</span>
            <span style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: E.amber }}>
              Peajes{canonDepts.length > 0 ? " en Ruta" : " — Nacional"}
            </span>
            <span style={{ marginLeft: "auto", fontSize: "9px", fontWeight: 700, color: E.amber, background: "rgba(245,158,11,0.12)", padding: "2px 8px", borderRadius: "8px" }}>
              {panelPeajes.length} estación{panelPeajes.length !== 1 ? "es" : ""}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "280px", overflowY: "auto" }}>
            {panelPeajes.map((p, i) => (
              <div key={i} style={{ background: dark ? "rgba(245,158,11,0.06)" : "#fefce8", border: `1px solid rgba(245,158,11,0.18)`, borderRadius: "7px", padding: "7px 10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "3px" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: dark ? "#e2eaf4" : "#1a2a3a", flex: 1 }}>💲 {p.name}</span>
                  <span style={{ fontSize: "9px", color: textMuted, fontWeight: 600 }}>{p.dept}</span>
                </div>
                <div style={{ fontSize: "10px", color: textMuted, marginBottom: "3px" }}>🛣 {p.via}</div>
                <div style={{ fontSize: "9px", color: E.amber, background: "rgba(245,158,11,0.1)", borderRadius: "4px", padding: "2px 6px", lineHeight: 1.7 }}>
                  {p.tarifa.split(" | ").map((t, j) => <span key={j} style={{ display: "block" }}>{t}</span>)}
                </div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: "9px", color: textMuted, marginTop: "6px" }}>Tarifas ref. INVIAS 2024 · Haga clic en el pin del mapa para más detalle</div>
        </div>
      )}

      {/* ── BÁSCULAS PANEL ── */}
      {showBasculas && (
        <div style={{ background: dark ? "rgba(139,92,246,0.05)" : "#f5f3ff", border: `1px solid rgba(139,92,246,0.25)`, borderRadius: "12px", padding: "12px 14px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "10px" }}>
            <span style={{ fontSize: "13px" }}>⚖</span>
            <span style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#8b5cf6" }}>
              Básculas INVIAS{canonDepts.length > 0 ? " en Ruta" : " — Nacional"}
            </span>
            <span style={{ marginLeft: "auto", fontSize: "9px", fontWeight: 700, color: "#8b5cf6", background: "rgba(139,92,246,0.12)", padding: "2px 8px", borderRadius: "8px" }}>
              {panelBasculas.length} estación{panelBasculas.length !== 1 ? "es" : ""}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "260px", overflowY: "auto" }}>
            {panelBasculas.map((b, i) => (
              <div key={i} style={{ background: dark ? "rgba(139,92,246,0.06)" : "#ede9fe", border: `1px solid rgba(139,92,246,0.18)`, borderRadius: "7px", padding: "7px 10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "3px" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: dark ? "#e2eaf4" : "#1a2a3a", flex: 1 }}>⚖ {b.name}</span>
                  <span style={{ fontSize: "9px", color: textMuted, fontWeight: 600 }}>{b.dept}</span>
                </div>
                <div style={{ fontSize: "10px", color: textMuted, marginBottom: "3px" }}>🛣 {b.via}</div>
                <div style={{ fontSize: "9px", color: "#8b5cf6", background: "rgba(139,92,246,0.1)", borderRadius: "4px", padding: "2px 6px" }}>
                  Sentido: {b.dir}
                </div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: "9px", color: textMuted, marginTop: "6px" }}>Estaciones de pesaje INVIAS — Haga clic en el pin del mapa para más detalle</div>
        </div>
      )}

      {/* ── POLICÍA NACIONAL PANEL ── */}
      {showPolicia && (
        <div style={{ background: dark ? "rgba(29,78,216,0.05)" : "#eff6ff", border: `1px solid rgba(59,130,246,0.3)`, borderRadius: "12px", padding: "12px 14px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "10px" }}>
            <span style={{ fontSize: "13px" }}>🚔</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#3b82f6" }}>
                Cierres Oficiales — Policía Nacional{canonDepts.length > 0 ? " (Ruta)" : ""}
              </div>
              {roadData?.fetchedAt && (
                <div style={{ fontSize: "8px", color: textMuted }}>
                  Actualizado: {new Date(roadData.fetchedAt).toLocaleString("es-CO")} · Fuente: policia.gov.co
                </div>
              )}
            </div>
            <span style={{ fontSize: "9px", fontWeight: 700, color: panelPolicia.length > 0 ? "#3b82f6" : "#10b981", background: panelPolicia.length > 0 ? "rgba(59,130,246,0.12)" : "rgba(16,185,129,0.12)", padding: "2px 8px", borderRadius: "8px" }}>
              {panelPolicia.length} cierre{panelPolicia.length !== 1 ? "s" : ""}
            </span>
          </div>
          {panelPolicia.length === 0 ? (
            <div style={{ textAlign: "center", fontSize: "11px", color: textMuted, padding: "12px 0" }}>
              {roadData?.error
                ? `⚠ ${roadData.error} — Verificar policia.gov.co/estado-de-las-vias`
                : `✅ Sin cierres oficiales reportados${canonDepts.length > 0 ? " en esta ruta" : ""}. Se actualiza automáticamente cada 2h.`}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "320px", overflowY: "auto" }}>
              {panelPolicia.map((c, i) => (
                <div key={i} style={{ background: dark ? "rgba(29,78,216,0.07)" : "#dbeafe", border: `1px solid rgba(59,130,246,0.2)`, borderRadius: "8px", padding: "8px 10px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                    <span style={{ fontSize: "9px", fontWeight: 800, color: c.conditionCode === "cierre_total" ? E.red : c.conditionCode === "cierre_parcial" ? E.amber : "#10b981", background: c.conditionCode === "cierre_total" ? "rgba(239,68,68,0.12)" : c.conditionCode === "cierre_parcial" ? "rgba(245,158,11,0.12)" : "rgba(16,185,129,0.12)", padding: "1px 5px", borderRadius: "4px" }}>
                      {c.conditionCode === "cierre_total" ? "🔴 TOTAL" : c.conditionCode === "cierre_parcial" ? "🟡 PARCIAL" : "⚠ DESVÍO"}
                    </span>
                    <span style={{ fontSize: "9px", fontWeight: 600, color: textMuted }}>{c.department}</span>
                    {c.indefinite && <span style={{ marginLeft: "auto", fontSize: "8px", color: E.red, fontWeight: 700 }}>INDEFINIDO</span>}
                  </div>
                  <div style={{ fontSize: "11px", fontWeight: 700, color: dark ? "#e2eaf4" : "#1e3a8a", marginBottom: "2px" }}>{c.via}</div>
                  <div style={{ fontSize: "10px", color: textMuted, marginBottom: "2px" }}>{c.sector}{c.km ? ` · KM ${c.km}` : ""}</div>
                  <div style={{ fontSize: "10px", color: dark ? "#94a3b8" : "#4b5563" }}>{c.reason}</div>
                  {c.alternativeRoute && c.alternativeRoute !== "Sin información" && (
                    <div style={{ fontSize: "9px", color: "#10b981", marginTop: "3px" }}>🔀 {c.alternativeRoute}</div>
                  )}
                  <div style={{ fontSize: "8px", color: textMuted, marginTop: "3px" }}>📅 {c.startDate}{c.endDate ? ` → ${c.endDate}` : ""}{c.responsibleEntity && c.responsibleEntity !== "N/A" ? ` · ${c.responsibleEntity}` : ""}</div>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "8px", paddingTop: "6px", borderTop: `1px solid rgba(59,130,246,0.15)` }}>
            <div style={{ fontSize: "9px", color: textMuted }}>Total nacional: {policiaConditions.filter(c => c.conditionCode !== "otro").length} cierres · Actualización automática cada 2h</div>
            <a href="https://www.policia.gov.co/estado-de-las-vias" target="_blank" rel="noopener noreferrer" style={{ fontSize: "9px", color: "#3b82f6", textDecoration: "none", fontWeight: 600 }}>Ver fuente ↗</a>
          </div>
        </div>
      )}

      {/* ── INVIAS PANEL ── */}
      {showInvias && (
        <div style={{ background: dark ? "rgba(217,119,6,0.05)" : "#fffbeb", border: `1px solid rgba(249,115,22,0.3)`, borderRadius: "12px", padding: "12px 14px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "10px" }}>
            <span style={{ fontSize: "13px" }}>🏗</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#f97316" }}>
                Cierres INVIAS{canonDepts.length > 0 ? " (Ruta)" : " — Nacional"}
              </div>
              {inviasData?.fetchedAt && (
                <div style={{ fontSize: "8px", color: textMuted }}>
                  Actualizado: {new Date(inviasData.fetchedAt).toLocaleString("es-CO")} · Fuente: invias.gov.co
                </div>
              )}
            </div>
            <span style={{ fontSize: "9px", fontWeight: 700, color: panelInvias.length > 0 ? "#f97316" : "#10b981", background: panelInvias.length > 0 ? "rgba(249,115,22,0.12)" : "rgba(16,185,129,0.12)", padding: "2px 8px", borderRadius: "8px" }}>
              {panelInvias.length} registro{panelInvias.length !== 1 ? "s" : ""}
            </span>
          </div>
          {panelInvias.length === 0 ? (
            <div style={{ textAlign: "center", fontSize: "11px", color: textMuted, padding: "12px 0" }}>
              {inviasData?.error
                ? `⚠ ${inviasData.error} — Verificar invias.gov.co/estado-vias`
                : `✅ Sin cierres INVIAS registrados${canonDepts.length > 0 ? " en esta ruta" : ""}. Se actualiza cada 2h.`}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "300px", overflowY: "auto" }}>
              {panelInvias.map((c, i) => (
                <div key={i} style={{ background: dark ? "rgba(217,119,6,0.07)" : "#fef3c7", border: `1px solid rgba(249,115,22,0.2)`, borderRadius: "8px", padding: "8px 10px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                    <span style={{ fontSize: "9px", fontWeight: 800, color: c.conditionCode === "cierre_total" ? E.red : c.conditionCode === "cierre_parcial" ? E.amber : c.conditionCode === "obra" ? "#f97316" : "#10b981", background: "rgba(0,0,0,0.06)", padding: "1px 5px", borderRadius: "4px" }}>
                      {c.conditionCode === "cierre_total" ? "🔴 TOTAL" : c.conditionCode === "cierre_parcial" ? "🟡 PARCIAL" : c.conditionCode === "obra" ? "🏗 OBRA" : c.conditionCode === "derrumbe" ? "⛰ DERRUMBE" : "⚠ OTRO"}
                    </span>
                    <span style={{ fontSize: "9px", fontWeight: 600, color: textMuted }}>{c.department}</span>
                    {c.indefinite && <span style={{ marginLeft: "auto", fontSize: "8px", color: E.red, fontWeight: 700 }}>INDEFINIDO</span>}
                  </div>
                  <div style={{ fontSize: "11px", fontWeight: 700, color: dark ? "#e2eaf4" : "#92400e", marginBottom: "2px" }}>{c.via}</div>
                  <div style={{ fontSize: "10px", color: textMuted, marginBottom: "2px" }}>{c.sector}{c.km ? ` · KM ${c.km}` : ""}</div>
                  <div style={{ fontSize: "10px", color: dark ? "#94a3b8" : "#4b5563" }}>{c.reason}</div>
                  {c.alternativeRoute && c.alternativeRoute !== "Sin información" && (
                    <div style={{ fontSize: "9px", color: "#10b981", marginTop: "3px" }}>🔀 {c.alternativeRoute}</div>
                  )}
                  <div style={{ fontSize: "8px", color: textMuted, marginTop: "3px" }}>📅 {c.startDate}{c.endDate ? ` → ${c.endDate}` : ""}</div>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "8px", paddingTop: "6px", borderTop: `1px solid rgba(249,115,22,0.15)` }}>
            <div style={{ fontSize: "9px", color: textMuted }}>Actualización automática cada 2h · Incluye obras, derrumbes y cierres</div>
            <a href="https://www.invias.gov.co/index.php/estado-vias" target="_blank" rel="noopener noreferrer" style={{ fontSize: "9px", color: "#f97316", textDecoration: "none", fontWeight: 600 }}>Ver fuente ↗</a>
          </div>
        </div>
      )}

      {/* ── UNIDADES MILITARES PANEL ── */}
      {showMilitary && (
        <div style={{ background: dark ? "rgba(22,163,74,0.05)" : "#f0fdf4", border: "1px solid rgba(22,163,74,0.2)", borderRadius: "12px", padding: "12px 14px" }}>
          {/* Header */}
          <div style={{ display: "flex", alignItems: "flex-start", gap: "8px", marginBottom: "8px" }}>
            <span style={{ fontSize: "14px" }}>🪖</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#16a34a" }}>
                Fuerzas Militares {canonDepts.length > 0 ? "— Unidades en Ruta" : "— Colombia"}
              </div>
              <div style={{ fontSize: "8px", color: textMuted }}>
                {canonDepts.length > 0 ? `Depts. afectados: ${canonDepts.join(", ")} · ordenadas por proximidad al origen` : "Dataset institucional público · Fuentes: ejercito.mil.co · armada.mil.co · fac.mil.co · policia.gov.co"}
              </div>
            </div>
            <span style={{ fontSize: "9px", fontWeight: 700, color: "#16a34a", background: "rgba(22,163,74,0.12)", padding: "2px 8px", borderRadius: "8px", whiteSpace: "nowrap" }}>
              {sortedMilitary.length} unidad{sortedMilitary.length !== 1 ? "es" : ""}
            </span>
          </div>

          {/* Branch filter pills row (compact) */}
          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", marginBottom: "8px" }}>
            {(["all","ejercito","armada","fuerza_aerea","policia"] as const).map(bk => {
              const meta = bk === "all" ? { color: "#64748b", icon: "🪖", label: `Todas (${MILITARY_UNITS.length})` } : { ...BRANCH_META[bk as MilitaryBranch], label: `${BRANCH_META[bk as MilitaryBranch].label} (${MILITARY_UNITS.filter(u => u.type === bk).length})` };
              return (
                <button key={bk} onClick={() => setMilitaryFilter(bk as MilitaryBranch | "all")}
                  style={{ fontSize: "9px", fontWeight: militaryFilter === bk ? 700 : 400, padding: "2px 8px", borderRadius: "20px", border: militaryFilter === bk ? `1px solid ${meta.color}` : "1px solid transparent", background: militaryFilter === bk ? `${meta.color}22` : "rgba(100,116,139,0.08)", color: militaryFilter === bk ? meta.color : textMuted, cursor: "pointer", transition: "all 0.12s" }}>
                  {meta.icon} {meta.label}
                </button>
              );
            })}
          </div>

          {/* Units list */}
          {sortedMilitary.length === 0 ? (
            <div style={{ textAlign: "center", fontSize: "11px", color: textMuted, padding: "12px 0" }}>
              Sin unidades para los filtros seleccionados{canonDepts.length > 0 ? " en esta ruta" : ""}.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "360px", overflowY: "auto" }}>
              {sortedMilitary.map(u => {
                const meta = BRANCH_META[u.type];
                return (
                  <div key={u.id} style={{ background: dark ? meta.bg : "#fff", border: `1px solid ${meta.color}33`, borderRadius: "8px", padding: "8px 10px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "9px", fontWeight: 800, color: meta.color, background: meta.bg, padding: "1px 6px", borderRadius: "4px" }}>
                        {meta.icon} {meta.label.toUpperCase()}
                      </span>
                      {u.division && (
                        <span style={{ fontSize: "8px", color: textMuted, background: "rgba(100,116,139,0.1)", padding: "1px 5px", borderRadius: "4px" }}>{u.division}</span>
                      )}
                      <span style={{ marginLeft: "auto", fontSize: "9px", color: textMuted }}>{u.city}, {u.department}</span>
                    </div>
                    <div style={{ fontSize: "11px", fontWeight: 700, color: dark ? "#e2e8f0" : "#1e293b", marginBottom: "2px" }}>{u.shortName}</div>
                    <div style={{ fontSize: "10px", color: textMuted, marginBottom: "4px" }}>{u.role}</div>
                    <div style={{ fontSize: "9px", color: textMuted, marginBottom: "4px" }}>
                      <strong>Cobertura:</strong> {u.depts.join(" · ")}
                    </div>
                    <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "9px", fontWeight: 600, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "4px", padding: "1px 7px", color: "#15803d" }}>📞 {u.phone}</span>
                      <span style={{ fontSize: "9px", fontWeight: 800, background: "#fef3c7", border: "1px solid #fde68a", borderRadius: "4px", padding: "1px 7px", color: "#b45309" }}>🆘 Emergencia: {u.emergency}</span>
                      {u.website && (
                        <a href={u.website} target="_blank" rel="noreferrer" style={{ fontSize: "8px", color: meta.color, textDecoration: "none", fontWeight: 600 }}>🌐 Web ↗</a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "8px", paddingTop: "6px", borderTop: "1px solid rgba(22,163,74,0.15)" }}>
            <span style={{ fontSize: "8px", color: textMuted }}>
              ⚠ Información pública institucional — Sin datos operacionales clasificados · Llame siempre al 123 o 159 en emergencia
            </span>
            <a href="https://www.mindefensa.gov.co" target="_blank" rel="noopener noreferrer" style={{ fontSize: "9px", color: "#16a34a", textDecoration: "none", fontWeight: 600 }}>MinDefensa ↗</a>
          </div>
        </div>
      )}

      {/* ── ROUTE SUMMARY CARDS ── */}
      {phase === "result" && routeResult && (
        <>
          {routeResult.isEstimated && (
            <div style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: "8px", padding: "8px 12px", fontSize: "10px", color: E.amber, display: "flex", gap: "6px", alignItems: "flex-start" }}>
              <span>⚠</span>
              <span><strong>Ruta estimada (línea directa)</strong> — Servidor de rutas no disponible. La línea trazada muestra la trayectoria aproximada y el análisis de riesgo sigue siendo válido.</span>
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px,1fr))", gap: "10px" }}>
            {[
              { label: "Distancia", value: fmtDist(routeResult.distance), sub: routeResult.isEstimated ? "línea directa (estimada)" : "por carretera", color: E.cyan, border: "rgba(0,212,255,0.25)" },
              { label: "Tiempo Est.", value: fmtTime(routeResult.duration), sub: routeResult.isEstimated ? "estimado a 60 km/h" : "conducción normal", color: E.violet, border: "rgba(139,92,246,0.25)" },
              { label: "Riesgo Compuesto", value: canonDepts.length ? `${avgScore}/100` : "—", sub: canonDepts.length ? rl.label : "Analizando…", color: rl.color, border: `${rl.color}44` },
              { label: "Paradas", value: String(vias.length), sub: vias.length === 0 ? "directo" : vias.length === 1 ? "1 parada" : `${vias.length} paradas`, color: E.amber, border: "rgba(245,158,11,0.25)" },
            ].map(c => (
              <div key={c.label} style={{ background: panelBg, border: `1px solid ${c.border}`, borderRadius: "10px", padding: "12px 14px" }}>
                <div style={{ fontSize: "9px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "5px" }}>{c.label}</div>
                <div style={{ fontSize: "20px", fontWeight: 800, color: c.color, lineHeight: 1 }}>{c.value}</div>
                <div style={{ fontSize: "10px", color: textMuted, marginTop: "3px" }}>{c.sub}</div>
              </div>
            ))}
          </div>

          {/* Departments */}
          {canonDepts.length > 0 && (
            <div style={{ background: panelBg, border: `1px solid ${borderC}`, borderRadius: "10px", padding: "11px 14px" }}>
              <div style={{ fontSize: "9px", fontWeight: 700, color: textMuted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "7px" }}>Departamentos en Ruta</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
                {canonDepts.map(d => {
                  const s = compositeScore(d, pirataMap[normPirataKey(d)] ?? 0);
                  const l = riskLabel(s);
                  return (
                    <span key={d} style={{ fontSize: "10px", padding: "3px 9px", borderRadius: "5px", background: l.bg, border: `1px solid ${l.color}33`, color: l.color, fontWeight: 600 }}>
                      {d} · {s}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active blockades */}
          {activeBlocks.length > 0 && (
            <div style={{ background: panelBg, border: "1px solid rgba(239,68,68,0.3)", borderRadius: "10px", padding: "12px 14px" }}>
              <div style={{ fontSize: "10px", fontWeight: 700, color: E.red, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: "8px" }}>
                🚨 {activeBlocks.length} Bloqueo{activeBlocks.length > 1 ? "s" : ""} Activo{activeBlocks.length > 1 ? "s" : ""}
              </div>
              {activeBlocks.map(b => (
                <div key={b.id} style={{ fontSize: "11px", marginBottom: "4px", color: textMain }}>
                  <strong style={{ color: E.red }}>•</strong> {b.department} — {b.location} ({b.date})
                </div>
              ))}
            </div>
          )}

          {/* Recommendations */}
          {recs.length > 0 && (
            <div style={{ background: panelBg, border: `1px solid ${borderC}`, borderRadius: "10px", padding: "12px 14px" }}>
              <div style={{ fontSize: "10px", fontWeight: 700, color: textMuted, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: "7px" }}>📋 Recomendaciones Operacionales</div>
              {recs.map((r, i) => (
                <div key={i} style={{ fontSize: "11px", color: textMain, lineHeight: 1.7, padding: "3px 0", borderBottom: i < recs.length-1 ? `1px solid ${borderC}` : "none" }}>{r}</div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ── Empty state ── */}
      {phase === "setup" && !origin && !dest && validVias.length === 0 && (
        <div style={{ textAlign: "center", padding: "24px 20px", fontSize: "11px", color: textMuted, lineHeight: 2 }}>
          <div style={{ fontSize: "28px", marginBottom: "8px" }}>🗺️</div>
          <strong style={{ color: textMain, fontSize: "12px" }}>Cómo trazar su ruta</strong><br/>
          <span>1. Haga clic en el mapa para marcar el <strong style={{ color: E.emerald }}>INICIO (A)</strong></span><br/>
          <span>2. Siga haciendo clic para agregar todos los <strong style={{ color: E.amber }}>PUNTOS INTERMEDIOS</strong> que necesite</span><br/>
          <span>3. El último punto que agregue será el <strong style={{ color: "#ff4757" }}>DESTINO (B)</strong> al generar la ruta</span><br/>
          <span style={{ fontSize: "10px" }}>También puede escribir nombres de ciudades en los campos de búsqueda</span>
        </div>
      )}
    </div>
  );
}
