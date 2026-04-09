/*
  Smart Travel Weather Planner (JavaScript)

  What this script does:
  - Reads city + date inputs
  - Tries to fetch real forecast data (no API key) from Open‑Meteo:
    1) Geocoding: city -> latitude/longitude
    2) Forecast: daily weather + humidity + wind (derived) for the date
  - If fetching fails (offline / blocked network), uses demo sample data
  - Generates:
    - Weather card (temp/condition/humidity/wind/feels-like)
    - Outfit suggestions based on temperature + rain
    - Safety insights (rain alerts, heat warnings, strong wind warnings)
    - Packing checklist saved to localStorage
*/

// -----------------------------
// Basic DOM helpers
// -----------------------------
function $(id) {
  return document.getElementById(id);
}

function setText(el, text) {
  el.textContent = String(text);
}

function show(el) {
  el.classList.remove("hidden");
}

function hide(el) {
  el.classList.add("hidden");
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

// -----------------------------
// Elements
// -----------------------------
const searchForm = $("searchForm");
const cityInput = $("cityInput");
const dateInput = $("dateInput");
const statusText = $("statusText");

const useTodayBtn = $("useTodayBtn");
const demoBtn = $("demoBtn");

const weatherCard = $("weatherCard");
const packingCard = $("packingCard");

const placeText = $("placeText");
const dateText = $("dateText");
const wxIcon = $("wxIcon");

const tempText = $("tempText");
const conditionText = $("conditionText");
const humidityText = $("humidityText");
const windText = $("windText");
const feelsText = $("feelsText");

const outfitText = $("outfitText");
const alertsList = $("alertsList");

const photo1 = $("photo1");
const photo2 = $("photo2");

const checklistGrid = $("checklistGrid");
const resetChecklistBtn = $("resetChecklistBtn");
const selectRecommendedBtn = $("selectRecommendedBtn");
const newItemInput = $("newItemInput");
const addItemBtn = $("addItemBtn");

// -----------------------------
// Default date = today
// -----------------------------
function toISODate(d) {
  // YYYY-MM-DD in local timezone
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

dateInput.value = toISODate(new Date());

// -----------------------------
// Weather code mapping (Open-Meteo)
// https://open-meteo.com/en/docs
// -----------------------------
const WEATHER_CODE = {
  0: { label: "Clear sky", icon: "☀️", category: "clear" },
  1: { label: "Mainly clear", icon: "🌤️", category: "clear" },
  2: { label: "Partly cloudy", icon: "⛅", category: "clouds" },
  3: { label: "Overcast", icon: "☁️", category: "clouds" },
  45: { label: "Fog", icon: "🌫️", category: "fog" },
  48: { label: "Depositing rime fog", icon: "🌫️", category: "fog" },
  51: { label: "Light drizzle", icon: "🌦️", category: "rain" },
  53: { label: "Drizzle", icon: "🌦️", category: "rain" },
  55: { label: "Dense drizzle", icon: "🌧️", category: "rain" },
  61: { label: "Slight rain", icon: "🌧️", category: "rain" },
  63: { label: "Rain", icon: "🌧️", category: "rain" },
  65: { label: "Heavy rain", icon: "🌧️", category: "rain" },
  71: { label: "Slight snow fall", icon: "🌨️", category: "snow" },
  73: { label: "Snow fall", icon: "🌨️", category: "snow" },
  75: { label: "Heavy snow fall", icon: "❄️", category: "snow" },
  80: { label: "Rain showers", icon: "🌦️", category: "rain" },
  81: { label: "Heavy showers", icon: "⛈️", category: "storm" },
  82: { label: "Violent showers", icon: "⛈️", category: "storm" },
  95: { label: "Thunderstorm", icon: "⛈️", category: "storm" },
  96: { label: "Thunderstorm with hail", icon: "⛈️", category: "storm" },
  99: { label: "Thunderstorm with heavy hail", icon: "⛈️", category: "storm" }
};

function mapWeatherCode(code) {
  return WEATHER_CODE[code] || { label: "Unknown", icon: "🌡️", category: "unknown" };
}

// -----------------------------
// Sample fallback data (used if API fails)
// -----------------------------
function buildSampleWeather(city, dateISO) {
  // A simple deterministic pseudo-random generator based on city+date
  const seed = Array.from(`${city}|${dateISO}`).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const t = 18 + (seed % 18); // 18..35
  const humidity = 45 + (seed % 45); // 45..89
  const wind = 8 + (seed % 25); // 8..32
  const code = seed % 5 === 0 ? 63 : seed % 7 === 0 ? 95 : seed % 2 === 0 ? 2 : 1;

  const wx = mapWeatherCode(code);
  return {
    source: "sample",
    cityName: city,
    dateISO,
    tempC: t,
    feelsLikeC: t + (humidity > 75 ? 2 : 0),
    humidityPct: humidity,
    windKmh: wind,
    weatherCode: code,
    condition: wx.label,
    category: wx.category
  };
}

// -----------------------------
// Real data fetch (Open-Meteo)
// -----------------------------
async function geocodeCity(cityName) {
  // Open-Meteo geocoding (no key)
  const url =
    "https://geocoding-api.open-meteo.com/v1/search?name=" +
    encodeURIComponent(cityName) +
    "&count=1&language=en&format=json";
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Geocoding failed");
  const data = await res.json();
  const best = data?.results?.[0];
  if (!best) throw new Error("City not found");

  const labelParts = [best.name, best.admin1, best.country].filter(Boolean);
  return {
    label: labelParts.join(", "),
    lat: best.latitude,
    lon: best.longitude
  };
}

async function fetchDailyForecast(lat, lon, dateISO) {
  // We request daily temperature, max wind speed and daily weather code.
  // Humidity and "feels_like" are typically hourly. To keep it simple:
  // - humidity: estimate using hourly RH at noon (12:00) if available
  // - feels_like: use hourly apparent_temperature at noon
  //
  // NOTE: This keeps UI consistent without needing a paid API.
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${encodeURIComponent(lat)}` +
    `&longitude=${encodeURIComponent(lon)}` +
    "&timezone=auto" +
    "&daily=temperature_2m_max,temperature_2m_min,weathercode,windspeed_10m_max,precipitation_sum" +
    "&hourly=relativehumidity_2m,apparent_temperature";

  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Forecast fetch failed");
  const data = await res.json();

  const daily = data?.daily;
  const hourly = data?.hourly;
  if (!daily?.time?.length) throw new Error("Forecast missing daily data");

  const dayIndex = daily.time.indexOf(dateISO);
  if (dayIndex === -1) {
    throw new Error("Selected date is outside the forecast range");
  }

  // Daily values
  const tMax = daily.temperature_2m_max?.[dayIndex];
  const tMin = daily.temperature_2m_min?.[dayIndex];
  const wCode = daily.weathercode?.[dayIndex];
  const windMax = daily.windspeed_10m_max?.[dayIndex];
  const precipSum = daily.precipitation_sum?.[dayIndex] ?? 0;

  // Hourly values: find "12:00" for that date in local timezone returned by API
  let humidityNoon = null;
  let apparentNoon = null;
  if (hourly?.time?.length) {
    const noonIdx = hourly.time.findIndex((t) => String(t).startsWith(`${dateISO}T12:`));
    if (noonIdx !== -1) {
      humidityNoon = hourly.relativehumidity_2m?.[noonIdx] ?? null;
      apparentNoon = hourly.apparent_temperature?.[noonIdx] ?? null;
    }
  }

  const avgTemp = typeof tMax === "number" && typeof tMin === "number" ? (tMax + tMin) / 2 : tMax ?? tMin;
  const wx = mapWeatherCode(wCode);

  return {
    source: "open-meteo",
    dateISO,
    tempC: typeof avgTemp === "number" ? avgTemp : null,
    feelsLikeC: typeof apparentNoon === "number" ? apparentNoon : (typeof avgTemp === "number" ? avgTemp : null),
    humidityPct: typeof humidityNoon === "number" ? humidityNoon : null,
    windKmh: typeof windMax === "number" ? windMax : null,
    precipitationMm: precipSum,
    weatherCode: wCode,
    condition: wx.label,
    category: wx.category
  };
}

// -----------------------------
// Suggestions + safety insights
// -----------------------------
function getOutfitSuggestion(tempC, category, precipitationMm) {
  if (tempC == null) return "Carry comfortable layers. Check the forecast closer to your travel time.";

  let base = "";
  if (tempC <= 10) base = "Very cold: thermal layer + warm jacket, scarf, and closed shoes.";
  else if (tempC <= 18) base = "Cool weather: light jacket/hoodie and long pants.";
  else if (tempC <= 28) base = "Comfortable: t‑shirt or light shirt, breathable fabrics.";
  else base = "Hot weather: light cotton clothes, cap, sunscreen, and water.";

  const rainHint = category === "rain" || category === "storm" || (precipitationMm ?? 0) >= 2;
  if (rainHint) base += " Also pack an umbrella or light raincoat.";

  return base;
}

function buildSafetyAlerts({ tempC, category, windKmh, precipitationMm }) {
  const alerts = [];

  // Rain / storm
  const heavyRain = (precipitationMm ?? 0) >= 10;
  if (category === "storm") {
    alerts.push("Storm warning: avoid open areas, beaches, and isolated roads. Keep power bank charged.");
  } else if (heavyRain) {
    alerts.push("Heavy rain alert: expect slippery roads and possible delays. Prefer cabs/metro over bikes.");
  } else if (category === "rain" || (precipitationMm ?? 0) >= 2) {
    alerts.push("Rain alert: carry rain protection and keep electronics waterproofed.");
  }

  // Heat
  if (typeof tempC === "number" && tempC >= 35) {
    alerts.push("Heat warning: avoid midday sun, drink ORS/water, and wear breathable clothing.");
  } else if (typeof tempC === "number" && tempC >= 32) {
    alerts.push("High heat: plan sightseeing in mornings/evenings and take shade breaks.");
  }

  // Wind
  if (typeof windKmh === "number" && windKmh >= 45) {
    alerts.push("Strong wind: be cautious near trees, hoardings, and coastal stretches.");
  }

  // General safety best-practice
  alerts.push("General safety: share your itinerary, keep emergency contacts, and prefer well-lit routes at night.");

  return alerts;
}

function setAlertsList(items) {
  alertsList.innerHTML = "";
  items.forEach((txt) => {
    const li = document.createElement("li");
    li.textContent = txt;
    alertsList.appendChild(li);
  });
}

// -----------------------------
// Photos (no key, UI only)
// -----------------------------
function setPhotos(cityLabel, category) {
  // Unsplash source endpoint: quick images without needing a key.
  // It's for UI polish; if blocked, images may fail silently.
  const q1 = encodeURIComponent(`${cityLabel} city travel India`);
  const q2 = encodeURIComponent(`${category} weather sky`);

  // Cache-bust so repeating searches can refresh
  const bust = `t=${Date.now()}`;
  photo1.src = `https://source.unsplash.com/800x600/?${q1}&${bust}`;
  photo2.src = `https://source.unsplash.com/800x600/?${q2}&${bust}`;
}

// -----------------------------
// Packing checklist (localStorage)
// -----------------------------
const CHECKLIST_STORAGE_KEY = "stwp_checklist_v1";

const DEFAULT_ITEMS = [
  { id: "id-proof", text: "ID proof / Tickets", group: "Basics" },
  { id: "wallet", text: "Wallet / UPI apps", group: "Basics" },
  { id: "water", text: "Water bottle", group: "Basics" },
  { id: "powerbank", text: "Power bank", group: "Tech" },
  { id: "charger", text: "Phone charger", group: "Tech" },
  { id: "meds", text: "Basic medicines", group: "Health" },
  { id: "sunscreen", text: "Sunscreen", group: "Weather" },
  { id: "cap", text: "Cap / Hat", group: "Weather" },
  { id: "umbrella", text: "Umbrella / Raincoat", group: "Weather" },
  { id: "jacket", text: "Light jacket", group: "Weather" },
  { id: "shoes", text: "Comfortable shoes", group: "Clothing" },
  { id: "sanitizer", text: "Sanitizer / Wet wipes", group: "Health" }
];

function loadChecklistState() {
  try {
    const raw = localStorage.getItem(CHECKLIST_STORAGE_KEY);
    if (!raw) return { items: DEFAULT_ITEMS, checked: {} };
    const parsed = JSON.parse(raw);
    if (!parsed?.items?.length) return { items: DEFAULT_ITEMS, checked: {} };
    return {
      items: parsed.items,
      checked: parsed.checked || {}
    };
  } catch {
    return { items: DEFAULT_ITEMS, checked: {} };
  }
}

function saveChecklistState(state) {
  localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(state));
}

let checklistState = loadChecklistState();
let lastRecommendedIds = new Set(); // updated after weather search

function renderChecklist() {
  checklistGrid.innerHTML = "";

  checklistState.items.forEach((it) => {
    const row = document.createElement("label");
    row.className = "check";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = Boolean(checklistState.checked[it.id]);
    cb.addEventListener("change", () => {
      checklistState.checked[it.id] = cb.checked;
      saveChecklistState(checklistState);
    });

    const text = document.createElement("div");
    text.className = "check-text";
    text.textContent = it.text;

    const tag = document.createElement("div");
    tag.className = "check-tag";
    tag.textContent = it.group || "Item";

    row.appendChild(cb);
    row.appendChild(text);
    row.appendChild(tag);

    checklistGrid.appendChild(row);
  });
}

renderChecklist();

function resetChecklist() {
  checklistState = { items: DEFAULT_ITEMS, checked: {} };
  saveChecklistState(checklistState);
  renderChecklist();
}

function addChecklistItem(text) {
  const trimmed = text.trim();
  if (!trimmed) return;

  const id = `custom_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  checklistState.items.unshift({ id, text: trimmed, group: "Custom" });
  checklistState.checked[id] = false;
  saveChecklistState(checklistState);
  renderChecklist();
}

function selectRecommended() {
  // Mark recommended items as checked (doesn't uncheck others)
  lastRecommendedIds.forEach((id) => {
    checklistState.checked[id] = true;
  });
  saveChecklistState(checklistState);
  renderChecklist();
}

resetChecklistBtn.addEventListener("click", resetChecklist);
addItemBtn.addEventListener("click", () => {
  addChecklistItem(newItemInput.value);
  newItemInput.value = "";
});
newItemInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addChecklistItem(newItemInput.value);
    newItemInput.value = "";
  }
});
selectRecommendedBtn.addEventListener("click", selectRecommended);

// -----------------------------
// Render weather results
// -----------------------------
function renderWeather({ cityLabel, dateISO, tempC, feelsLikeC, humidityPct, windKmh, condition, icon, category, precipitationMm }) {
  show(weatherCard);
  show(packingCard);

  setText(placeText, cityLabel);
  setText(dateText, `Travel date: ${dateISO}`);

  setText(wxIcon, icon);
  setText(tempText, tempC == null ? "—" : `${tempC.toFixed(1)}°C`);
  setText(conditionText, condition || "—");

  setText(humidityText, humidityPct == null ? "—" : `${Math.round(humidityPct)}%`);
  setText(windText, windKmh == null ? "—" : `${Math.round(windKmh)} km/h`);
  setText(feelsText, feelsLikeC == null ? "—" : `${feelsLikeC.toFixed(1)}°C`);

  const outfit = getOutfitSuggestion(tempC, category, precipitationMm);
  setText(outfitText, outfit);

  const alerts = buildSafetyAlerts({ tempC, category, windKmh, precipitationMm });
  setAlertsList(alerts);

  setPhotos(cityLabel, category || "weather");

  // Update recommended checklist items
  const recommended = new Set(["id-proof", "wallet", "water", "charger", "powerbank", "shoes", "meds"]);
  if (typeof tempC === "number" && tempC >= 32) {
    recommended.add("sunscreen");
    recommended.add("cap");
  }
  if (typeof tempC === "number" && tempC <= 18) {
    recommended.add("jacket");
  }
  if (category === "rain" || category === "storm" || (precipitationMm ?? 0) >= 2) {
    recommended.add("umbrella");
  }
  lastRecommendedIds = recommended;

  setText(statusText, "Updated. Tip: click “Select recommended (from weather)” for quick packing.");
}

function setBusy(msg) {
  setText(statusText, msg);
}

// -----------------------------
// Main search flow
// -----------------------------
async function runSearch({ city, dateISO, forceDemo = false }) {
  const cleanCity = city.trim();
  if (!cleanCity) return;

  hide(weatherCard);
  hide(packingCard);
  setBusy(forceDemo ? "Loading demo weather…" : "Fetching live weather…");

  // If user picked a past date, still allow, but message it.
  const todayISO = toISODate(new Date());
  if (dateISO < todayISO) {
    setBusy("Past date selected. Showing best-effort forecast/demo for learning purposes.");
  }

  try {
    if (forceDemo) throw new Error("Forced demo");

    const geo = await geocodeCity(cleanCity);
    const forecast = await fetchDailyForecast(geo.lat, geo.lon, dateISO);

    const wx = mapWeatherCode(forecast.weatherCode);
    const cityLabel = geo.label;

    // Some fields may be null; fill with reasonable display fallbacks
    const tempC = typeof forecast.tempC === "number" ? forecast.tempC : null;
    const feelsLikeC = typeof forecast.feelsLikeC === "number" ? forecast.feelsLikeC : tempC;
    const humidityPct = typeof forecast.humidityPct === "number" ? forecast.humidityPct : null;
    const windKmh = typeof forecast.windKmh === "number" ? forecast.windKmh : null;

    renderWeather({
      cityLabel,
      dateISO,
      tempC,
      feelsLikeC,
      humidityPct,
      windKmh,
      precipitationMm: forecast.precipitationMm ?? 0,
      condition: wx.label,
      icon: wx.icon,
      category: wx.category
    });
  } catch (err) {
    // Fallback to sample data if anything fails
    const sample = buildSampleWeather(cleanCity, dateISO);
    const wx = mapWeatherCode(sample.weatherCode);
    renderWeather({
      cityLabel: `${cleanCity} (demo)`,
      dateISO,
      tempC: sample.tempC,
      feelsLikeC: sample.feelsLikeC,
      humidityPct: sample.humidityPct,
      windKmh: sample.windKmh,
      precipitationMm: wx.category === "rain" ? 6 : wx.category === "storm" ? 14 : 0,
      condition: wx.label,
      icon: wx.icon,
      category: wx.category
    });

    setText(
      statusText,
      "Live weather couldn’t be fetched (offline/blocked). Showing demo weather data instead."
    );
  }
}

// -----------------------------
// Events
// -----------------------------
searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  runSearch({
    city: cityInput.value,
    dateISO: dateInput.value,
    forceDemo: false
  });
});

useTodayBtn.addEventListener("click", () => {
  dateInput.value = toISODate(new Date());
  setText(statusText, "Set date to today.");
});

demoBtn.addEventListener("click", () => {
  const city = cityInput.value.trim() || "Goa";
  const dateISO = dateInput.value || toISODate(new Date());
  runSearch({ city, dateISO, forceDemo: true });
});

// Nice default for first-time users
if (!cityInput.value) cityInput.value = "Goa";

