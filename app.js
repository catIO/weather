// ── Weather code → emoji + description mapping ──
const WMO_CODES = {
  0: ['☀️', 'Clear sky'],
  1: ['🌤️', 'Mainly clear'],
  2: ['⛅', 'Partly cloudy'],
  3: ['☁️', 'Overcast'],
  45: ['😶‍🌫️', 'Foggy'],
  48: ['😶‍🌫️', 'Depositing rime fog'],
  51: ['🌦️', 'Light drizzle'],
  53: ['🌦️', 'Moderate drizzle'],
  55: ['🌧️', 'Dense drizzle'],
  56: ['🌧️', 'Light freezing drizzle'],
  57: ['🌧️', 'Dense freezing drizzle'],
  61: ['🌧️', 'Slight rain'],
  63: ['🌧️', 'Moderate rain'],
  65: ['🌧️', 'Heavy rain'],
  66: ['🌧️', 'Light freezing rain'],
  67: ['🌧️', 'Heavy freezing rain'],
  71: ['🌨️', 'Slight snow'],
  73: ['🌨️', 'Moderate snow'],
  75: ['🌨️', 'Heavy snow'],
  77: ['🌨️', 'Snow grains'],
  80: ['🌦️', 'Slight rain showers'],
  81: ['🌧️', 'Moderate rain showers'],
  82: ['🌧️', 'Heavy rain showers'],
  85: ['🌨️', 'Slight snow showers'],
  86: ['🌨️', 'Heavy snow showers'],
  94: ['🌩️', 'Thunderstorm in vicinity'],
  95: ['⛈️', 'Thunderstorm'],
  96: ['⛈️', 'Thunderstorm with slight hail'],
  99: ['⛈️', 'Thunderstorm with heavy hail'],
};

function weatherInfo(code) {
  return WMO_CODES[code] || ['❓', 'Unknown'];
}

/**
 * Parses Open-Meteo local ISO timestamps ("2026-07-23T07:00") into true UTC Date objects.
 * Open-Meteo returns timestamps formatted in location local time without an offset suffix.
 */
function parseOpenMeteoTime(timeStr, utcOffsetSeconds = 0) {
  if (!timeStr) return new Date();
  const utcDate = new Date(timeStr.endsWith('Z') ? timeStr : timeStr + 'Z');
  return new Date(utcDate.getTime() - utcOffsetSeconds * 1000);
}

/**
 * Finds the array index for the active hour/slot matching `now` in Open-Meteo time arrays.
 */
function findCurrentTimeIndex(times = [], utcOffsetSeconds = 0, now = new Date()) {
  if (!times || !times.length) return 0;
  let idx = times.findIndex((t) => parseOpenMeteoTime(t, utcOffsetSeconds) > now) - 1;
  if (idx < 0) {
    const firstTime = parseOpenMeteoTime(times[0], utcOffsetSeconds);
    idx = now < firstTime ? 0 : times.length - 1;
  }
  return idx;
}

function getHourlyIcon(code, precipProb, cape) {
  if ([94, 95, 96, 99].includes(code)) {
    return weatherInfo(code)[0];
  }
  if (cape >= 500 && precipProb >= 30) {
    return '⛈️';
  }
  return weatherInfo(code)[0];
}

// Derive a representative daily icon from hourly data (daytime hours 6am-9pm)
// instead of using the daily weather_code which picks the single "worst" event.
function getDailyIcon(data, dayStr, dailyPoP = null) {
  const hourlyTimes = data.hourly.time;
  const dayStart = dayStr + 'T00:00';
  const dayEnd = dayStr + 'T23:00';
  const daytimeStart = dayStr + 'T06:00';
  const daytimeEnd = dayStr + 'T21:00';

  // Collect daytime (6am-9pm) and full-day (12am-11pm) hourly data
  const daytimeHours = [];
  let fullDayThunderHours = 0;
  let fullDayRainHours = 0;
  const isWetDay = dailyPoP != null && dailyPoP >= 60;

  for (let h = 0; h < hourlyTimes.length; h++) {
    const t = hourlyTimes[h];
    if (t < dayStart || t > dayEnd) continue;

    const code = data.hourly.weather_code[h];
    const precip = data.hourly.precipitation_probability[h] || 0;
    const cape = data.hourly.cape ? data.hourly.cape[h] : 0;

    if ([94, 95, 96, 99].includes(code) || (cape >= 500 && precip >= 40)) {
      fullDayThunderHours++;
    } else if (code >= 51 && (precip >= 30 || isWetDay)) {
      fullDayRainHours++;
    } else if (code >= 51 && precip >= 15) {
      fullDayRainHours += 0.5;
    }

    if (t >= daytimeStart && t <= daytimeEnd) {
      let hourlyAqi = null;
      let hourlyPm25 = null;
      if (data.aqi && data.aqi.hourly) {
        const aqiIdx = data.aqi.hourly.time.indexOf(t);
        if (aqiIdx !== -1) {
          hourlyAqi = data.aqi.hourly.us_aqi[aqiIdx];
          hourlyPm25 = data.aqi.hourly.pm2_5[aqiIdx];
        }
      }
      daytimeHours.push({
        code,
        precip,
        cape,
        aqi: hourlyAqi,
        pm2_5: hourlyPm25,
      });
    }
  }

  if (daytimeHours.length === 0) {
    // Fallback to daily code if no hourly data
    return weatherInfo(data.daily.weather_code[
      data.daily.time.indexOf(dayStr)
    ])[0];
  }

  // Count hours by category, weighted by precipitation probability
  let thunderHours = 0;
  let rainHours = 0;
  let cloudyHours = 0;
  let clearHours = 0;
  let smokyHours = 0;

  // Only count smoky hours if WAQI current confirms poor air (>= 100)
  const waqiGate = (data.aqi?.current?.us_aqi ?? 0) >= 100;

  for (const hr of daytimeHours) {
    const { code, precip, cape, aqi, pm2_5 } = hr;
    if ([94, 95, 96, 99].includes(code) || (cape >= 500 && precip >= 40)) {
      thunderHours++;
    } else if (code >= 51 && (precip >= 30 || isWetDay)) {
      // Count as rain if precip probability supports it or if day is an established wet event
      rainHours++;
    } else if (code >= 51 && precip >= 15) {
      // Borderline rain — count as half cloud, half rain
      rainHours += 0.5;
      cloudyHours += 0.5;
    } else if (waqiGate && aqi != null && (aqi >= 100 || pm2_5 >= 35) && (code <= 3 || code === 45 || code === 48)) {
      // Haze/smoke overrides clear/partly cloudy/foggy skies
      smokyHours++;
    } else if (code >= 2 || (precip >= 20 && precip < 30)) {
      cloudyHours++;
    } else {
      clearHours++;
    }
  }

  const total = daytimeHours.length;

  // Determine icon based on daytime proportions + significant overnight/24h rain
  if (thunderHours >= 2 || thunderHours / total >= 0.15 || fullDayThunderHours >= 2) {
    return '⛈️';
  }
  if (rainHours / total >= 0.4 || fullDayRainHours >= 6) {
    return '🌧️';
  }
  if (rainHours / total >= 0.2 || fullDayRainHours >= 2 || (isWetDay && fullDayRainHours >= 1)) {
    return '🌦️';
  }
  if (smokyHours >= 2 || smokyHours / total >= 0.15) {
    // If there is any active rain or thunder hours, prioritize showing it over haze
    if (thunderHours > 0) return '⛈️';
    if (rainHours > 0) return '🌦️';
    return '😶‍🌫️';
  }
  if (cloudyHours / total >= 0.7) {
    return '☁️';
  }
  if (cloudyHours / total >= 0.4) {
    return '⛅';
  }
  if (cloudyHours / total >= 0.2 || (clearHours + smokyHours) < total) {
    return '🌤️';
  }
  return '☀️';
}

function windDirection(degrees) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
    'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(degrees / 22.5) % 16];
}

function pressureTrend(data) {
  const times = data.hourly?.time ?? [];
  const pressures = data.hourly?.pressure_msl ?? [];
  if (!times.length || !pressures.length) return 'Steady';
  const offset = data.utc_offset_seconds ?? 0;
  const now = new Date();
  let nowIdx = findCurrentTimeIndex(times, offset, now);
  const threeHoursAgo = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  let pastIdx = findCurrentTimeIndex(times, offset, threeHoursAgo);
  const diff = pressures[nowIdx] - pressures[pastIdx];
  if (diff > 2) return 'Rising fast';
  if (diff > 0.5) return 'Rising';
  if (diff < -2) return 'Falling fast';
  if (diff < -0.5) return 'Falling';
  return 'Steady';
}

// ── DOM refs ──
const $ = (id) => document.getElementById(id);
const searchInput = $('searchInput');
const searchBtn = $('searchBtn');
const geoBtn = $('geoBtn');
const shareBtn = $('shareBtn');
const settingsBtn = $('settingsBtn');
const settingsPanel = $('settingsPanel');
const closeSettings = $('closeSettings');
const suggestionsEl = $('suggestions');
const loadingEl = $('loading');
const errorEl = $('error');
const currentEl = $('current');
const hourlyEl = $('hourly');
const dailyEl = $('daily');
const emptyStateEl = $('emptyState');
const saveLocationBtn = $('saveLocationBtn');
const locationsList = $('locationsList');

const summaryModal = $('summaryModal');
const closeSummaryBtn = $('closeSummary');
const summaryText = $('summaryText');
const weatherSummaryBtn = $('weatherSummaryBtn');
const refreshIndicatorEl = $('refreshIndicator');
const stormAlertEl = $('stormAlert');
const stormAlertIconEl = $('stormAlertIcon');
const stormAlertTitleEl = $('stormAlertTitle');
const stormAlertDetailEl = $('stormAlertDetail');
const radarCardEl = $('radarCard');
const radarToggleBtn = $('radarToggleBtn');
const expandRadarBtn = $('expandRadarBtn');
const expandRadarIcon = $('expandRadarIcon');
const closeRadarBtn = $('closeRadarBtn');
const radarPlayBtn = $('radarPlayBtn');
const radarPlayIcon = $('radarPlayIcon');
const radarScrubber = $('radarScrubber');
const radarTimeLabel = $('radarTimeLabel');
const radarFrameLabel = $('radarFrameLabel');
const radarCompactTimeLabel = $('radarCompactTimeLabel');
const radarCompactFrameLabel = $('radarCompactFrameLabel');
const radarTimelineTicks = $('radarTimelineTicks');
const radarRangeBtns = document.querySelectorAll('.radar-range-btn');
let latestWeatherData = null;
let latestAlerts = [];
let latestNWSObservation = null;

// ── Settings (localStorage) ──
// Country-based unit defaults (applied only on first use)
const METRIC_COUNTRIES = new Set(); // Most countries use metric; we track the exceptions
const IMPERIAL_COUNTRIES = new Set(['US', 'LR', 'MM']); // Fahrenheit / mph / inch

function getDefaultsForCountry(countryCode) {
  if (IMPERIAL_COUNTRIES.has(countryCode)) {
    return { unit: 'fahrenheit', windUnit: 'mph', precipUnit: 'inch', pressureUnit: 'inHg', distanceUnit: 'mi' };
  }
  if (countryCode === 'GB') {
    return { unit: 'celsius', windUnit: 'mph', precipUnit: 'mm', pressureUnit: 'hPa', distanceUnit: 'mi' };
  }
  // Metric defaults for all other countries
  return { unit: 'celsius', windUnit: 'kmh', precipUnit: 'mm', pressureUnit: 'hPa', distanceUnit: 'km' };
}

function detectCountryDefaults() {
  // Only run on first use (no saved settings exist)
  if (localStorage.getItem('weather_settings')) return;
  try {
    // Derive country from locale (no network call needed)
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || navigator.language || '';
    const parts = locale.split('-');
    const country = (parts[parts.length - 1] || '').toUpperCase();
    if (country.length === 2) {
      const defaults = getDefaultsForCountry(country);
      Object.assign(settings, defaults);
      saveSettings(settings);
      // Update UI toggles to reflect detected defaults
      document.querySelectorAll('.unit-btn').forEach((btn) =>
        btn.classList.toggle('active', btn.dataset.unit === settings.unit)
      );
      ['windUnit', 'precipUnit', 'pressureUnit', 'distanceUnit'].forEach(key => {
        const el = $(key);
        if (el) el.value = settings[key];
      });
    }
  } catch { /* Intl not available — keep hardcoded defaults */ }
}

function loadSettings() {
  try {
    return Object.assign({
      unit: 'fahrenheit',
      windUnit: 'mph',
      precipUnit: 'inch',
      pressureUnit: 'inHg',
      distanceUnit: 'mi'
    }, JSON.parse(localStorage.getItem('weather_settings')) || {});
  } catch {
    return { unit: 'fahrenheit', windUnit: 'mph', precipUnit: 'inch', pressureUnit: 'inHg', distanceUnit: 'mi' };
  }
}

function saveSettings(settings) {
  localStorage.setItem('weather_settings', JSON.stringify(settings));
}

let settings = loadSettings();

// ── Saved locations (localStorage) ──
function loadLocations() {
  try {
    return JSON.parse(localStorage.getItem('weather_locations')) || [];
  } catch { return []; }
}

function saveLocations(locations) {
  localStorage.setItem('weather_locations', JSON.stringify(locations));
}

let savedLocations = loadLocations();
let currentLocation = null; // { lat, lon, name }

// ── Toast ──
function showToast(message) {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2000);
}


// ── Share button ──
shareBtn.addEventListener('click', () => {
  const url = window.location.href;
  navigator.clipboard.writeText(url).then(() => {
    showToast('Link copied');
  });
});

// ── Settings UI ──
settingsBtn.addEventListener('click', () => {
  settingsPanel.classList.toggle('hidden');
});

closeSettings.addEventListener('click', () => {
  settingsPanel.classList.add('hidden');
});

// Init unit toggle state
function initUnitToggle() {
  document.querySelectorAll('.unit-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.unit === settings.unit);
    btn.addEventListener('click', () => {
      if (btn.dataset.unit === settings.unit) return;
      settings.unit = btn.dataset.unit;
      saveSettings(settings);
      document.querySelectorAll('.unit-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.unit === settings.unit)
      );
      // Re-fetch if we have a current location
      if (currentLocation) {
        fetchWeather(currentLocation.lat, currentLocation.lon, currentLocation.name, { silent: true, force: true });
      }
    });
  });

  ['windUnit', 'precipUnit', 'pressureUnit', 'distanceUnit'].forEach(key => {
    const select = $(key);
    if (select) {
      select.value = settings[key];
      select.addEventListener('change', () => {
        settings[key] = select.value;
        saveSettings(settings);
        if (currentLocation) {
          fetchWeather(currentLocation.lat, currentLocation.lon, currentLocation.name, { silent: true, force: true });
        }
      });
    }
  });
}
initUnitToggle();

// ── Saved Locations UI ──
function renderLocations() {
  locationsList.innerHTML = '';
  if (savedLocations.length === 0) {
    locationsList.innerHTML = '<div class="empty-locations">Search for a city, then tap + to save it</div>';
    return;
  }
  savedLocations.forEach((loc, idx) => {
    const div = document.createElement('div');
    div.className = 'location-item';
    div.innerHTML = `
      <span class="location-name">${loc.name}</span>
      <button class="location-remove" data-idx="${idx}" aria-label="Remove"><span class="material-icons">delete</span></button>
    `;
    div.addEventListener('click', (e) => {
      if (e.target.closest('.location-remove')) return;
      fetchWeather(loc.lat, loc.lon, loc.name);
    });
    div.querySelector('.location-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      savedLocations.splice(idx, 1);
      saveLocations(savedLocations);
      renderLocations();
    });
    locationsList.appendChild(div);
  });
}
renderLocations();

saveLocationBtn.addEventListener('click', () => {
  if (!currentLocation) {
    showError('Search for a city first, then save it.');
    return;
  }
  const exists = savedLocations.some(
    (l) => l.lat === currentLocation.lat && l.lon === currentLocation.lon
  );
  if (exists) return;
  savedLocations.push({ ...currentLocation });
  saveLocations(savedLocations);
  renderLocations();
});

// ── Recent searches (localStorage, max 3) ──
function loadRecentSearches() {
  try {
    return JSON.parse(localStorage.getItem('weather_recent_searches')) || [];
  } catch { return []; }
}

function saveRecentSearch(loc) {
  let recents = loadRecentSearches();
  // Remove duplicate if exists
  recents = recents.filter(r => !(r.lat === loc.lat && r.lon === loc.lon));
  // Add to front
  recents.unshift(loc);
  // Keep only 3
  if (recents.length > 3) recents.length = 3;
  localStorage.setItem('weather_recent_searches', JSON.stringify(recents));
}

// ── Geocoding search ──
let debounceTimer;

searchInput.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) {
    suggestionsEl.classList.add('hidden');
    if (q.length === 0) showRecentSearches();
    return;
  }
  debounceTimer = setTimeout(() => searchLocations(q), 300);
});

searchInput.addEventListener('focus', () => {
  if (searchInput.value.trim().length < 2) {
    showRecentSearches();
  }
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    suggestionsEl.classList.add('hidden');
    const q = searchInput.value.trim();
    if (currentLocation && q === currentLocation.name) {
      fetchWeather(currentLocation.lat, currentLocation.lon, currentLocation.name);
      return;
    }
    if (q.length >= 2) searchLocations(q, true);
  }
});

searchBtn.addEventListener('click', () => {
  suggestionsEl.classList.add('hidden');
  const q = searchInput.value.trim();
  if (currentLocation && q === currentLocation.name) {
    fetchWeather(currentLocation.lat, currentLocation.lon, currentLocation.name);
    return;
  }
  if (q.length >= 2) searchLocations(q, true);
});

geoBtn.addEventListener('click', () => {
  if (!navigator.geolocation) {
    showError('Geolocation is not supported by your browser.');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      fetchWeather(pos.coords.latitude, pos.coords.longitude, 'My Location');
    },
    () => showError('Unable to retrieve your location.')
  );
});

async function searchLocations(query, autoSelect = false) {
  try {
    const cityName = query.split(',')[0].trim();
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=5&language=en&format=json`;
    const res = await fetch(url);
    const data = await res.json();
    if (!data.results || data.results.length === 0) {
      if (autoSelect) showError('No locations found.');
      suggestionsEl.classList.add('hidden');
      return;
    }
    if (autoSelect) {
      let selectedLoc = data.results[0];
      if (query.includes(',')) {
        const parts = query.toLowerCase().split(',').map(p => p.trim());
        const match = data.results.find(r => {
          const rStr = formatLocation(r).toLowerCase();
          return parts.every(p => rStr.includes(p));
        });
        if (match) selectedLoc = match;
      }

      const loc = selectedLoc;
      suggestionsEl.classList.add('hidden');
      searchInput.value = '';
      searchInput.blur();
      const name = formatLocation(loc);
      saveRecentSearch({ lat: loc.latitude, lon: loc.longitude, name });
      fetchWeather(loc.latitude, loc.longitude, name);
      return;
    }
    renderSuggestions(data.results);
  } catch {
    showError('Failed to search locations.');
  }
}

function formatLocation(loc) {
  const parts = [loc.name];
  if (loc.admin1 && loc.admin1 !== loc.name) parts.push(loc.admin1);
  if (loc.country_code) parts.push(loc.country_code);
  else if (loc.country) parts.push(loc.country);
  return parts.join(', ');
}

function renderSuggestions(results) {
  suggestionsEl.innerHTML = '';
  results.forEach((loc) => {
    const div = document.createElement('div');
    div.className = 'suggestion-item';
    div.textContent = formatLocation(loc);
    div.addEventListener('click', () => {
      suggestionsEl.classList.add('hidden');
      searchInput.value = '';
      searchInput.blur();
      const name = formatLocation(loc);
      saveRecentSearch({ lat: loc.latitude, lon: loc.longitude, name });
      fetchWeather(loc.latitude, loc.longitude, name);
    });
    suggestionsEl.appendChild(div);
  });
  suggestionsEl.classList.remove('hidden');
}

function showRecentSearches() {
  const recents = loadRecentSearches();
  if (recents.length === 0) {
    suggestionsEl.classList.add('hidden');
    return;
  }
  suggestionsEl.innerHTML = '';
  recents.forEach((loc) => {
    const div = document.createElement('div');
    div.className = 'suggestion-item';
    div.textContent = loc.name;
    div.addEventListener('click', () => {
      suggestionsEl.classList.add('hidden');
      searchInput.value = '';
      searchInput.blur();
      fetchWeather(loc.lat, loc.lon, loc.name);
    });
    suggestionsEl.appendChild(div);
  });
  suggestionsEl.classList.remove('hidden');
}

// Close suggestions when clicking outside
document.addEventListener('click', (e) => {
  if (!e.target.closest('header')) {
    suggestionsEl.classList.add('hidden');
  }
});

// ── Weather fetching ──
async function fetchWeather(lat, lon, name, { silent = false, force = false, maxAgeMs = STALE_MS } = {}) {
  // Skip if same location and data is still fresh (avoids duplicate calls)
  if (silent && !force && latestWeatherData && currentLocation &&
    currentLocation.lat === lat && currentLocation.lon === lon &&
    Date.now() - lastFetchTime < maxAgeMs) {
    return;
  }

  const hasData = silent && latestWeatherData;
  emptyStateEl.classList.add('hidden');
  if (hasData) {
    showRefreshIndicator(true);
  } else {
    showLoading(true);
    hideError();
    hideWeather();
  }
  if (!currentLocation || currentLocation.lat !== lat || currentLocation.lon !== lon) {
    isRadarDismissed = false;
  }
  currentLocation = { lat, lon, name };
  latestAlerts = [];
  latestNWSObservation = null;
  stormAlertEl.classList.add('hidden');
  stormAlertEl.classList.remove('storm-severe');
  lastFetchTime = Date.now();
  localStorage.setItem('weather_last_fetch_time', String(lastFetchTime));
  localStorage.setItem('weather_last_location', JSON.stringify(currentLocation));

  // Update URL hash for sharing
  updatingHash = true;
  location.hash = `${lat},${lon},${name.replace(/ /g, '+')}`;
  updatingHash = false;

  const tempUnit = settings.unit;
  const windUnit = settings.windUnit;
  const precipUnit = settings.precipUnit;

  try {
    const params = new URLSearchParams({
      latitude: lat,
      longitude: lon,
      current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,dew_point_2m,uv_index,pressure_msl,wind_gusts_10m,precipitation,cape,cloud_cover',
      hourly: 'temperature_2m,relative_humidity_2m,dew_point_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation_probability,precipitation,pressure_msl,wind_gusts_10m,cape',
      minutely_15: 'lightning_potential,cape,weather_code',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_direction_10m_dominant,precipitation_probability_max,precipitation_sum,precipitation_hours',
      temperature_unit: tempUnit,
      wind_speed_unit: windUnit,
      precipitation_unit: precipUnit,
      past_hours: 24,
      forecast_days: 10,
      timezone: 'auto',
    });

    // Open-Meteo defaults to `best_match`, which seamlessly blends high-resolution
    // regional models (e.g. NOAA 3km HRRR in CONUS) for short-term convective &
    // precipitation accuracy with global models (GFS/ECMWF) for extended days.

    const weatherUrl = `https://api.open-meteo.com/v1/forecast?${params}`;

    const weatherRes = await fetch(weatherUrl, { cache: 'no-cache' });
    if (!weatherRes.ok) throw new Error('Weather API error');
    const data = await weatherRes.json();

    latestWeatherData = data;

    // Fetch NWS alerts and observations (US only)
    const isUSLocation = lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66;
    if (isUSLocation) {
      // Await observation before first render to avoid icon/description flash;
      // timeout after 3s so we don't block indefinitely
      await Promise.race([
        fetchNWSObservation(lat, lon),
        new Promise(r => setTimeout(r, 3000))
      ]);
      fetchNWSAlerts(lat, lon); // alerts banner can load async
    } else {
      // Clear US-only data from previous location
      latestAlerts = [];
      latestNWSObservation = null;
      stormAlertEl.classList.add('hidden');
      stormAlertEl.classList.remove('storm-severe');
    }

    renderCurrent(data, name);
    renderHourly(data);
    renderDaily(data);
    lastFetchTime = Date.now();
    localStorage.setItem('weather_last_fetch_time', String(lastFetchTime));
  } catch (err) {
    console.error(err);
    if (!hasData) {
      showError('Failed to fetch weather data. Please try again.');
    }
  } finally {
    showLoading(false);
    showRefreshIndicator(false);
  }
}

// ── Rendering ──
function unitLabel() { return settings.unit === 'fahrenheit' ? '°F' : '°C'; }
function windLabel() {
  if (settings.windUnit === 'kmh') return 'km/h';
  if (settings.windUnit === 'ms') return 'm/s';
  if (settings.windUnit === 'kn') return 'knots';
  return 'mph';
}

// ── Smart condition derivation using all available signals ──
function deriveCurrentCode(data) {
  const obs = latestNWSObservation;
  const c = data.current;
  let code = c.weather_code;
  const obsPrecip = (obs?.precipitation != null && obs.precipitation > 0) ? obs.precipitation : 0;
  const modelPrecip = (c.precipitation != null && c.precipitation > 0) ? c.precipitation : 0;
  const precip = Math.max(modelPrecip, obsPrecip); // mm or inch depending on unit

  // --- Priority 0: Active severe WARNING upgrade ---
  // Only active severe WARNINGS (e.g. Severe Thunderstorm Warning, Tornado Warning) force condition upgrades.
  // Watches (e.g. Severe Thunderstorm Watch), advisories, and statements display in the NWS alert banner but do not fake current weather.
  if (latestAlerts && latestAlerts.length > 0) {
    const severeWarning = latestAlerts.find(alert => {
      const event = alert.event || '';
      return /warning/i.test(event) && !/watch|advisory|outlook|statement/i.test(event);
    });

    if (severeWarning) {
      const event = severeWarning.event || '';
      if (/thunderstorm|tornado|hurricane|tropical|squall/i.test(event)) return 95;
      if (/flash flood warning|river flood warning/i.test(event)) return 65;
      if (/blizzard warning|ice storm warning|winter storm warning/i.test(event)) return 75;
    }
  }

  // Check minutely_15 for thunderstorm codes in the current window (±15 min)
  const now = new Date();
  const offset = data.utc_offset_seconds ?? 0;
  const m15Times = data.minutely_15?.time ?? [];
  const codeM15 = data.minutely_15?.weather_code ?? [];
  const lpiArr = data.minutely_15?.lightning_potential ?? [];
  const capeM15 = data.minutely_15?.cape ?? [];

  let m15Idx = findCurrentTimeIndex(m15Times, offset, now);
  // Look at current slot and the one before (covers ±15 min window)
  const m15Window = [m15Idx - 1, m15Idx, m15Idx + 1].filter(
    (i) => i >= 0 && i < m15Times.length
  );

  let nearLPI = 0;
  let nearCape = 0;
  let m15StormCode = null;
  let m15PrecipCode = null;
  for (const i of m15Window) {
    if (lpiArr[i] != null && lpiArr[i] > nearLPI) nearLPI = lpiArr[i];
    if (capeM15[i] != null && capeM15[i] > nearCape) nearCape = capeM15[i];
    if ([95, 96, 99].includes(codeM15[i]) && m15StormCode === null) {
      m15StormCode = codeM15[i];
    }
    if (codeM15[i] >= 51 && m15PrecipCode === null) {
      m15PrecipCode = codeM15[i];
    }
  }

  // Also grab hourly CAPE and weather code for the current hour
  const hourTimes = data.hourly?.time ?? [];
  const capeHourly = data.hourly?.cape ?? [];
  const codeHourly = data.hourly?.weather_code ?? [];
  let hIdx = findCurrentTimeIndex(hourTimes, offset, now);
  const hourlyCape = capeHourly[hIdx] ?? 0;
  const hourlyCode = codeHourly[hIdx] ?? null;
  const maxCape = Math.max(nearCape, hourlyCape);

  // --- Priority 1: Convective / Storm signals ---
  if (nearLPI > 0.1 || m15StormCode !== null) {
    code = precip > 0 ? 95 : 94; // Active rain = Thunderstorm; Dry = Thunderstorm in vicinity
  } else if (maxCape >= 1000 && precip > 0) {
    code = 95; // High CAPE + active precipitation = likely convective storm
  } else if (code <= 3 && m15PrecipCode !== null) {
    code = m15PrecipCode;
  } else if (code <= 3 && hourlyCode !== null && hourlyCode >= 51) {
    code = hourlyCode;
  }

  // --- Priority 2: Precipitation intensity mapping ---
  if (precip > 0 && code <= 3) {
    const isInch = settings.precipUnit === 'inch';
    const heavy = isInch ? 0.3 : 7.6;
    const moderate = isInch ? 0.1 : 2.5;
    if (precip >= heavy) code = 65;
    else if (precip >= moderate) code = 63;
    else code = 61;
  } else if ([61, 80].includes(code) && precip > 0) {
    const isInch = settings.precipUnit === 'inch';
    const heavy = isInch ? 0.3 : 7.6;
    const moderate = isInch ? 0.1 : 2.5;
    if (precip >= heavy) code = 65;
    else if (precip >= moderate) code = 63;
  }

  // --- Priority 3: Dry Sky Condition Validation (Grid Cloud Cover + Station Overrides) ---
  // If no active rain/storm at location (precip === 0 and nearLPI <= 0.1):
  // Prioritizes location-specific grid cloud cover percentage when available to determine sky condition (0..3),
  // preventing distant or out-of-date airport observations from overriding local clear sky conditions,
  // while retaining station fog (45) and vicinity thunderstorm (94) overrides.
  if (precip === 0 && nearLPI <= 0.1) {
    if (obs && obs.weatherCode === 94) {
      code = 94; // Vicinity thunderstorm
    } else if (obs && obs.weatherCode === 45) {
      code = 45; // Fog
    } else if (c.cloud_cover != null) {
      // Use location grid cloud cover percentage
      const cloudCover = c.cloud_cover;
      if (cloudCover >= 75) code = 3;       // Overcast
      else if (cloudCover >= 40) code = 2;  // Partly cloudy
      else if (cloudCover >= 15) code = 1;  // Mainly clear
      else code = 0;                        // Clear sky
    } else if (obs && obs.weatherCode != null && obs.weatherCode >= 0 && obs.weatherCode <= 3) {
      // Fallback to ground station observed sky cover when grid cloud cover is unavailable
      code = obs.weatherCode;
    } else {
      code = [0, 1, 2, 3].includes(c.weather_code) ? c.weather_code : 0;
    }
  }

  // Active ground observation upgrade: if model says dry (code <= 3) or drizzle (51..57) while ground station observes active rain/snow (>= 61)
  if (code <= 3 || (code < 61 && obs?.weatherCode >= 61)) {
    if (obs?.weatherCode != null && obs.weatherCode >= 51) {
      code = obs.weatherCode;
    } else if (obs?.precipitation != null && obs.precipitation > 0) {
      const isInch = settings.precipUnit === 'inch';
      const heavy = isInch ? 0.3 : 7.6;
      const moderate = isInch ? 0.1 : 2.5;
      if (obs.precipitation >= heavy) code = 65;
      else if (obs.precipitation >= moderate) code = 63;
      else code = 61;
    }
  }

  return code;
}

function renderCurrent(data, name) {
  const c = data.current;
  const code = deriveCurrentCode(data);

  let [icon, desc] = weatherInfo(code);

  // NWS Ground-Station Observation overrides (temp, humidity, dew point, pressure only)
  // Wind and description come from Open-Meteo model (more accurate at exact coordinates)
  const obs = latestNWSObservation;
  const temp = obs?.temperature != null ? obs.temperature : c.temperature_2m;
  const humidity = obs?.humidity != null ? obs.humidity : c.relative_humidity_2m;
  const dewPoint = obs?.dewPoint != null ? obs.dewPoint : c.dew_point_2m;
  // Wind always from Open-Meteo (NWS stations have frequent nulls and terrain bias)
  const windSpeed = c.wind_speed_10m;
  const gusts = c.wind_gusts_10m;
  const isCalm = windSpeed === 0;
  const windDir = c.wind_direction_10m;
  const obsPrecip = (obs?.precipitation != null && obs.precipitation > 0) ? obs.precipitation : 0;
  const modelPrecip = (c.precipitation != null && c.precipitation > 0) ? c.precipitation : 0;
  const precip = Math.max(obsPrecip, modelPrecip);

  // Description comes from deriveCurrentCode (Open-Meteo model), not NWS text

  // Override weather icon and description only if AQI is very elevated (visible haze)
  // and there is no active severe weather/precipitation warning or watch.
  if (data.aqi && data.aqi.current) {
    const aqiVal = data.aqi.current.us_aqi;
    const hasRainOrStormAlert = latestAlerts && latestAlerts.some(alert => {
      const event = alert.event || '';
      return /thunderstorm|storm|flood|tornado|hurricane|tropical|gale|marine|rain|precipitation|shower/i.test(event)
        && !/air quality|heat/i.test(event);
    });
    if (aqiVal >= 150 && [0, 1, 2, 3, 45, 48].includes(code) && !hasRainOrStormAlert) {
      icon = '😶‍🌫️';
      const isSmoke = latestAlerts && latestAlerts.some(alert => {
        const text = `${alert.event || ''} ${alert.headline || ''} ${alert.description || ''}`;
        return /smoke|wildfire/i.test(text);
      });
      const name = isSmoke ? 'Smoke' : 'Haze';
      desc = aqiVal >= 200 ? `Dense ${name}` : name;
    }
  }

  $('cityName').textContent = name;
  const now = new Date();
  const localDateStr = now.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  }) + '  ·  ' + now.toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit',
  });

  // Show location's local time if it differs from user's timezone
  const locTz = data.timezone;
  let dateDisplay = localDateStr;
  if (locTz) {
    try {
      const locTime = now.toLocaleTimeString('en-US', {
        hour: 'numeric', minute: '2-digit',
        timeZone: locTz,
      });
      const myTime = now.toLocaleTimeString('en-US', {
        hour: 'numeric', minute: '2-digit',
      });
      if (locTime !== myTime) {
        dateDisplay += `  ·  ${locTime} local`;
      }
    } catch { /* invalid timezone, skip */ }
  }
  $('currentDate').textContent = dateDisplay;
  $('weatherIcon').textContent = icon;
  $('currentTemp').textContent = `${Math.round(temp)}${unitLabel()}`;
  $('weatherDesc').textContent = desc;
  $('dewPoint').textContent = `${Math.round(dewPoint)}${unitLabel()}`;
  $('humidity').textContent = `${Math.round(humidity)}%`;
  const windSpeedVal = Math.round(windSpeed);
  const gustsSpan = $('windGusts');
  const windDirEl = $('windDir');
  if (isCalm) {
    $('windSpeed').textContent = 'Calm';
    gustsSpan.style.display = 'none';
    windDirEl.innerHTML = '';
  } else if (gusts != null && gusts > windSpeedVal) {
    $('windSpeed').textContent = `${windSpeedVal} ${windLabel()}`;
    gustsSpan.textContent = `Gusts: ${Math.round(gusts)} ${windLabel()}`;
    gustsSpan.style.display = 'block';
    windDirEl.innerHTML = `${windDirection(windDir)}<span class="wind-dir">${String(Math.round(windDir)).padStart(3, '0')}°</span>`;
  } else {
    $('windSpeed').textContent = `${windSpeedVal} ${windLabel()}`;
    gustsSpan.style.display = 'none';
    windDirEl.innerHTML = `${windDirection(windDir)}<span class="wind-dir">${String(Math.round(windDir)).padStart(3, '0')}°</span>`;
  }

  // Pressure with 3-hour trend
  let currentPressure = latestNWSObservation?.pressure != null ? latestNWSObservation.pressure : c.pressure_msl;
  let pressureUnitLabel = 'hPa';
  if (settings.pressureUnit === 'inHg') {
    currentPressure = (currentPressure * 0.02953).toFixed(2);
    pressureUnitLabel = 'inHg';
  } else {
    currentPressure = Math.round(currentPressure);
  }
  const trend = pressureTrend(data);
  $('pressure').innerHTML = `${currentPressure} ${pressureUnitLabel}<span class="pressure-trend">${trend}</span>`;

  $('uvIndex').textContent = c.uv_index != null ? Math.round(c.uv_index) : '—';

  // Air Quality index tile
  const aqiValueSpan = $('aqiValue');
  const aqiTile = aqiValueSpan.closest('.detail');

  if (data.aqi && data.aqi.current) {
    const aqiVal = data.aqi.current.us_aqi;

    aqiValueSpan.textContent = aqiVal != null ? Math.round(aqiVal) : '—';
    aqiTile.classList.toggle('elevated-severe', aqiVal >= 150);
    aqiTile.classList.toggle('elevated', aqiVal >= 101 && aqiVal < 150);

    // Show AQI tile only when there's an active air quality alert OR WAQI >= 100
    const hasAqAlert = latestAlerts && latestAlerts.some(a => /air quality/i.test(a.event));
    if (aqiVal >= 100 || hasAqAlert) {
      latestAlerts && latestAlerts.some(a => /air quality/i.test(a.event));
      aqiTile.classList.remove('hidden');
    } else {
      aqiTile.classList.add('hidden');
    }
  } else {
    aqiTile.classList.add('hidden');
    aqiValueSpan.textContent = '—';
    aqiTile.classList.remove('elevated', 'elevated-severe');
  }

  // ── Precipitation Card: 24h Accumulation & Next 24h Outlook ──
  const isInch = settings.precipUnit === 'inch';
  const hourlyTimes = data.hourly?.time ?? [];
  const hourlyPrecip = data.hourly?.precipitation ?? [];
  const offset = data.utc_offset_seconds ?? 0;
  const currentHourIdx = findCurrentTimeIndex(hourlyTimes, offset, now);

  let past24hAccum = 0;
  let next24hExpected = 0;

  if (hourlyTimes.length && hourlyPrecip.length && currentHourIdx >= 0) {
    const startPastIdx = Math.max(0, currentHourIdx - 24);
    for (let h = startPastIdx; h < currentHourIdx; h++) {
      past24hAccum += (hourlyPrecip[h] ?? 0);
    }
    // Include current hour's precipitation
    const currentModelHr = hourlyPrecip[currentHourIdx] ?? 0;
    const currentObsHr = obs?.precipitation != null && obs.precipitation > 0 ? obs.precipitation : 0;
    past24hAccum += Math.max(currentModelHr, currentObsHr);

    const endNextIdx = Math.min(hourlyTimes.length, currentHourIdx + 24);
    for (let h = currentHourIdx; h < endNextIdx; h++) {
      next24hExpected += (hourlyPrecip[h] ?? 0);
    }
  }

  // Format strings
  const past24hStr = isInch ? `${past24hAccum.toFixed(2)}″` : `${Math.round(past24hAccum * 10) / 10} mm`;
  const next24hStr = isInch ? `${next24hExpected.toFixed(2)}″` : `${Math.round(next24hExpected * 10) / 10} mm`;
  const precipUnitRateLabel = isInch ? 'in/hr' : 'mm/hr';

  const isPrecipEvent = past24hAccum >= 0.005 || next24hExpected >= 0.005 || precip > 0 || (code >= 51 && code <= 99);
  const pastTile = $('precipTile');
  const forecastTile = $('precipForecastTile');
  const uvTile = $('uvTile') || $('uvIndex')?.closest('.detail');

  if (isPrecipEvent) {
    // Show dual precip cards side-by-side; hide UV Index (irrelevant during rain/storms)
    forecastTile?.classList.remove('hidden');
    uvTile?.classList.add('hidden');

    if ($('precipPast24h')) $('precipPast24h').textContent = past24hStr;
    if ($('precipPastLabel')) $('precipPastLabel').textContent = 'in last 24h';
    if ($('precipExpected')) $('precipExpected').textContent = next24hStr;
    if ($('precipExpectedLabel')) $('precipExpectedLabel').textContent = 'in next 24h';
  } else {
    // Dry weather: hide secondary forecast card, show UV index
    forecastTile?.classList.add('hidden');
    uvTile?.classList.remove('hidden');

    if ($('precipPast24h')) $('precipPast24h').textContent = 'None';
    if ($('precipPastLabel')) $('precipPastLabel').textContent = 'in last 24h';
  }


  // Fallback for legacy precipRate element if still referenced
  if ($('precipRate')) {
    $('precipRate').textContent = precip > 0 ? `${precip.toFixed(2)} ${precipUnitRateLabel}` : 'None';
  }

  // CAPE (from current, or nearest minutely_15 or hourly)
  let capeVal = data.current?.cape ?? null;
  if (capeVal == null) {
    const offsetCape = data.utc_offset_seconds ?? 0;
    const now2 = new Date();
    const m15T = data.minutely_15?.time ?? [];
    const m15C = data.minutely_15?.cape ?? [];
    let capeIdx = findCurrentTimeIndex(m15T, offsetCape, now2);
    capeVal = m15C[capeIdx] ?? null;
    if (capeVal == null) {
      const hT = data.hourly?.time ?? [];
      const hC = data.hourly?.cape ?? [];
      let hIdx = findCurrentTimeIndex(hT, offsetCape, now2);
      capeVal = hC[hIdx] ?? 0;
    }
  }
  $('cape').textContent = `${Math.round(capeVal)} J/kg`;

  // ── Highlight elevated tiles ──
  const isFahrenheit = settings.unit === 'fahrenheit';
  const gustThresholdMph = settings.windUnit === 'kmh' ? 32 : (settings.windUnit === 'ms' ? 9 : 20);
  const gustSevere = settings.windUnit === 'kmh' ? 48 : (settings.windUnit === 'ms' ? 13 : 30);

  // Wind tile
  const windTile = $('windSpeed').closest('.detail');
  windTile.classList.toggle('elevated-severe', gusts >= gustSevere);
  windTile.classList.toggle('elevated', gusts >= gustThresholdMph && gusts < gustSevere);

  // UV tile
  const uvVal = c.uv_index ?? 0;
  if (uvTile) {
    uvTile.classList.toggle('elevated-severe', uvVal >= 8);
    uvTile.classList.toggle('elevated', uvVal >= 6 && uvVal < 8);
  }

  // Precip tiles elevation based on 24h accumulation or active rate
  const heavyThreshold = isInch ? 0.75 : 20; // 0.75 in or 20 mm in 24h
  const modThreshold = isInch ? 0.25 : 6.5;   // 0.25 in or 6.5 mm in 24h

  if (pastTile) {
    const isHeavyPast = past24hAccum >= heavyThreshold;
    const isModPast = past24hAccum >= modThreshold;
    pastTile.classList.toggle('elevated-severe', isHeavyPast);
    pastTile.classList.toggle('elevated', isModPast && !isHeavyPast);
  }

  if (forecastTile) {
    const isHeavyFuture = next24hExpected >= heavyThreshold || precip >= (isInch ? 0.3 : 7.6);
    const isModFuture = next24hExpected >= modThreshold || precip >= (isInch ? 0.1 : 2.5);
    forecastTile.classList.toggle('elevated-severe', isHeavyFuture);
    forecastTile.classList.toggle('elevated', isModFuture && !isHeavyFuture);
  }

  // CAPE tile
  const capeTile = $('cape').closest('.detail');
  capeTile.classList.toggle('elevated-severe', capeVal >= 1000);
  capeTile.classList.toggle('elevated', capeVal >= 500 && capeVal < 1000);

  // Pressure tile (falling fast)
  const pressureTile = $('pressure').closest('.detail');
  pressureTile.classList.toggle('elevated', trend === 'Falling fast');
  pressureTile.classList.remove('elevated-severe');

  // Update browser tab favicon dynamically to match the current condition emoji
  updateFavicon(icon);

  // Update Live Radar visibility: strictly for active precipitation or high probability within the next hour
  const hasActivePrecip = precip > 0 || (code >= 51 && code <= 99) || (latestNWSObservation?.precipitation > 0) || (latestNWSObservation?.weatherCode >= 51 && latestNWSObservation?.weatherCode <= 99);

  let hasImminentPrecip = false;
  if (data.hourly && data.hourly.time) {
    const currentHourIdx = findCurrentTimeIndex(data.hourly.time, data.utc_offset_seconds);
    const nextHours = [currentHourIdx, currentHourIdx + 1].filter(i => i >= 0 && i < data.hourly.time.length);
    for (const hIdx of nextHours) {
      const prob = data.hourly.precipitation_probability?.[hIdx] ?? 0;
      const hPrecip = data.hourly.precipitation?.[hIdx] ?? 0;
      const hCode = data.hourly.weather_code?.[hIdx] ?? 0;
      if (prob >= 60 || (prob >= 40 && hPrecip > 0) || (hPrecip >= 0.5) || (prob >= 50 && hCode >= 51 && hCode <= 99)) {
        hasImminentPrecip = true;
        break;
      }
    }
  }

  const shouldShowRadar = hasActivePrecip || hasImminentPrecip;
  updateRadarVisibility(shouldShowRadar);

  currentEl.classList.remove('hidden');
}

// ── NWS Alerts (US only) ──
async function fetchNWSAlerts(lat, lon) {
  try {
    const res = await fetch(
      `https://api.weather.gov/alerts/active?point=${lat},${lon}&status=actual`,
      {
        headers: { 'User-Agent': '(weather-pwa, contact@example.com)' },
        cache: 'no-cache'
      }
    );
    if (!res.ok) {
      // Non-US location or API issue — just hide the alert
      stormAlertEl.classList.add('hidden');
      stormAlertEl.classList.remove('storm-severe');
      latestAlerts = [];
      return;
    }
    const json = await res.json();
    renderNWSAlert(json.features || []);
  } catch {
    // Network error — silently hide alert
    stormAlertEl.classList.add('hidden');
    stormAlertEl.classList.remove('storm-severe');
    latestAlerts = [];
  }
}

function cleanAlertText(text) {
  if (!text) return '';
  return text
    .replace(/\s*(?:by|issued by)\s+(?:NWS|National Weather Service)\s+[A-Za-z0-9/&,\s-]+?(?=\.|$|\.\.\.)/gi, '')
    .trim();
}

function renderNWSAlert(features) {
  // Filter to active alerts (use ends or expires as expiry)
  const now = new Date();
  let alerts = features
    .map((f) => {
      const p = f.properties;
      return {
        ...p,
        headline: cleanAlertText(p.headline),
        description: cleanAlertText(p.description),
      };
    })
    .filter((p) => {
      if (p.status !== 'Actual') return false;
      const expiry = p.ends || p.expires;
      return !expiry || new Date(expiry) > now;
    });

  // Keep only the latest alert if there are multiple of the same event
  alerts.sort((a, b) => new Date(b.sent || 0) - new Date(a.sent || 0));
  const seenEvents = new Set();
  alerts = alerts.filter((a) => {
    if (seenEvents.has(a.event)) return false;
    seenEvents.add(a.event);
    return true;
  });

  latestAlerts = alerts;

  if (latestWeatherData && currentLocation) {
    renderCurrent(latestWeatherData, currentLocation.name);
  }

  if (alerts.length === 0) {
    stormAlertEl.classList.add('hidden');
    stormAlertEl.classList.remove('storm-severe');
    return;
  }

  // Sort by severity: Extreme > Severe > Moderate > Minor > Unknown
  const sevOrder = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
  alerts.sort((a, b) => (sevOrder[a.severity] ?? 4) - (sevOrder[b.severity] ?? 4));

  const top = alerts[0];
  const isSevere = top.severity === 'Extreme' || top.severity === 'Severe';

  stormAlertEl.classList.remove('hidden');
  stormAlertEl.classList.toggle('storm-severe', isSevere);
  stormAlertTitleEl.textContent = top.event;
  stormAlertDetailEl.textContent = top.headline || top.description?.slice(0, 120) || '';

  // If there's an active air quality or smoke alert, fetch WAQI for real station AQI
  const hasAqAlert = alerts.some(a =>
    /air quality|smoke|dense smoke/i.test(a.event)
  );
  if (hasAqAlert && currentLocation) {
    fetchWAQI(currentLocation.lat, currentLocation.lon);
  }

  if (latestWeatherData && currentLocation) {
    renderCurrent(latestWeatherData, currentLocation.name);
  }
}

// ── WAQI AQI fetch (only called when AQ/smoke alert is active) ──
async function fetchWAQI(lat, lon) {
  try {
    const res = await fetch(`/api/air-quality?lat=${lat}&lon=${lon}`);
    if (!res.ok) return;
    const json = await res.json();
    if (json?.status !== 'ok' || !json.data) return;
    const waqi = json.data;
    if (!latestWeatherData) return;
    latestWeatherData.aqi = {
      current: {
        us_aqi: waqi.aqi,
        pm2_5: waqi.iaqi?.pm25?.v ?? 0,
      },
    };
    if (currentLocation) {
      renderCurrent(latestWeatherData, currentLocation.name);
    }
  } catch (err) {
    console.warn('WAQI fetch failed:', err);
  }
}

// ── NWS Ground-Station Observations (US only) ──
function mapNWSTextToWmoCode(text) {
  if (!text) return null;
  const t = text.toLowerCase();

  if (t.includes('thunderstorm') || t.includes('tornado') || t.includes('squall')) {
    if (t.includes('vicinity') || t.includes('vc')) return 94; // Explicit Thunderstorm in vicinity
    return 95;
  }
  if (t.includes('heavy rain') || t.includes('heavy shower')) return 65;
  if (t.includes('moderate rain') || t.includes('rain shower') || t.includes('showers') || t.includes('rain')) {
    if (t.includes('light')) return 61;
    if (t.includes('heavy')) return 65;
    return 63;
  }
  if (t.includes('drizzle') || t.includes('mist')) return 51;
  if (t.includes('heavy snow') || t.includes('blizzard')) return 75;
  if (t.includes('snow') || t.includes('ice') || t.includes('hail') || t.includes('sleet')) {
    if (t.includes('light')) return 71;
    return 73;
  }
  if (t.includes('fog') || t.includes('haze') || t.includes('smoke')) return 45;
  if (t.includes('overcast') || t.includes('cloudy')) {
    if (t.includes('partly')) return 2;
    if (t.includes('mostly')) return 3;
    return 3;
  }
  if (t.includes('fair') || t.includes('clear') || t.includes('sunny')) return 0;

  return null;
}

function parseNWSObservationCode(p) {
  if (!p) return null;

  // 1. Structured presentWeather array
  if (Array.isArray(p.presentWeather) && p.presentWeather.length > 0) {
    for (const item of p.presentWeather) {
      const w = (item.weather || '').toLowerCase();
      const raw = (item.rawString || '').toUpperCase();
      const intensity = (item.intensity || '').toLowerCase();
      const modifier = (item.modifier || '').toLowerCase();

      if (w.includes('thunderstorm') || raw.includes('TS')) {
        if (modifier.includes('vicinity') || raw.includes('VCTS')) return 94;
        return 95;
      }
      if (w.includes('rain') || raw.includes('RA')) {
        if (intensity === 'heavy' || raw.startsWith('+')) return 65;
        if (intensity === 'light' || raw.startsWith('-')) return 61;
        return 63;
      }
      if (w.includes('drizzle') || raw.includes('DZ')) {
        if (intensity === 'heavy' || raw.startsWith('+')) return 55;
        if (intensity === 'light' || raw.startsWith('-')) return 51;
        return 53;
      }
      if (w.includes('snow') || raw.includes('SN')) {
        if (intensity === 'heavy' || raw.startsWith('+')) return 75;
        if (intensity === 'light' || raw.startsWith('-')) return 71;
        return 73;
      }
      if (w.includes('ice') || w.includes('hail') || raw.includes('PL') || raw.includes('GR')) {
        return 73;
      }
      if (w.includes('fog') || raw.includes('FG')) {
        return 45;
      }
    }
  }

  // 2. Raw METAR message tokens (e.g. VCTS, +RA, -RA, RA, TSRA, DZ, SN)
  if (p.rawMessage && typeof p.rawMessage === 'string') {
    const raw = p.rawMessage.toUpperCase();
    if (/\bVCTS\b/.test(raw)) return 94;
    if (/\b(\+|-)?TSRA\b|\bTS\b/.test(raw)) return 95;
    if (/\b\+RA\b/.test(raw)) return 65;
    if (/\b-RA\b/.test(raw)) return 61;
    if (/\bRA\b/.test(raw)) return 63;
    if (/\b\+DZ\b/.test(raw)) return 55;
    if (/\b-DZ\b/.test(raw)) return 51;
    if (/\bDZ\b/.test(raw)) return 53;
    if (/\b\+SN\b/.test(raw)) return 75;
    if (/\b-SN\b/.test(raw)) return 71;
    if (/\bSN\b/.test(raw)) return 73;
    if (/\bFG\b/.test(raw)) return 45;
  }

  // 3. Positive precipitation rate (takes precedence over generic dry/cloudy text <= 3)
  let precipCode = null;
  let measuredMm = null;
  if (p.precipitationLastHour?.value != null && p.precipitationLastHour.value > 0.00005) {
    const unit = p.precipitationLastHour.unitCode || '';
    if (unit.includes('in')) measuredMm = p.precipitationLastHour.value * 25.4;
    else if (unit.includes('mm')) measuredMm = p.precipitationLastHour.value;
    else measuredMm = p.precipitationLastHour.value * 1000; // NWS meters to mm
  } else if (raw) {
    const pMatch = raw.match(/\bP(\d{4})\b/);
    if (pMatch) {
      measuredMm = (parseInt(pMatch[1], 10) / 100) * 25.4;
    }
  }

  if (measuredMm != null && measuredMm > 0.1) {
    if (measuredMm >= 7.6) precipCode = 65;
    else if (measuredMm >= 2.5) precipCode = 63;
    else precipCode = 61;
  }

  // 4. Fallback to textDescription
  const fromText = mapNWSTextToWmoCode(p.textDescription);
  if (fromText != null) {
    // If text reports active storm/snow/rain (>= 51) or fog (45), prefer it
    if (fromText >= 51 || fromText === 45) return fromText;
    // If text was generic sky cover (0..3) but ground gauge measured rain, return rain code
    if (precipCode != null) return precipCode;
    return fromText;
  }

  if (precipCode != null) return precipCode;
  return null;
}

function parseNWSValue(property, targetUnit) {
  if (!property || property.value == null) return null;
  const val = property.value;
  const unit = property.unitCode || '';

  if (targetUnit === 'temp') {
    if (unit.includes('degC')) {
      return settings.unit === 'fahrenheit' ? (val * 9 / 5) + 32 : val;
    }
    if (unit.includes('degF')) {
      return settings.unit === 'celsius' ? (val - 32) * 5 / 9 : val;
    }
    return val;
  }

  if (targetUnit === 'wind') {
    // NWS unitCode comes as e.g. "wmoUnit:m_s-1", "wmoUnit:km_h-1", "wmoUnit:knot"
    let speedMs = val; // assume m/s as default
    if (unit.includes('km_h') || unit.includes('km/h')) {
      speedMs = val / 3.6;
    } else if (unit.includes('knot') || unit.includes('kt')) {
      speedMs = val * 0.514444;
    } else if (unit.includes('mile_h') || unit.includes('mi/h') || unit.includes('mph')) {
      speedMs = val * 0.44704;
    }
    // m_s-1 / m/s: val is already m/s, speedMs stays as val

    if (settings.windUnit === 'mph') return speedMs * 2.23694;
    if (settings.windUnit === 'kmh') return speedMs * 3.6;
    if (settings.windUnit === 'kn') return speedMs * 1.94384;
    return speedMs;
  }

  if (targetUnit === 'pressure') {
    if (unit.includes('Pa')) {
      return val / 100; // Convert Pa to hPa
    }
    return val;
  }

  return val;
}

function parseNWSPrecip(property, rawMessage = '') {
  let valMm = null;

  if (property && property.value != null) {
    const val = property.value;
    const unit = property.unitCode || '';

    if (unit.includes('in')) {
      valMm = val * 25.4;
    } else if (unit.includes('mm')) {
      valMm = val;
    } else if (unit.includes(':m') || unit.includes('meter') || val < 0.5) {
      // NWS returns 'unit:m' or 'wmoUnit:m' (meters). Convert meters to millimeters.
      valMm = val * 1000;
    } else {
      valMm = val;
    }
  }

  // Fallback to METAR Pxxxx group (hourly precip in hundredths of an inch, e.g. P0018 = 0.18 in)
  if ((valMm == null || valMm === 0) && rawMessage) {
    const pMatch = rawMessage.match(/\bP(\d{4})\b/);
    if (pMatch) {
      const hundredths = parseInt(pMatch[1], 10);
      valMm = (hundredths / 100) * 25.4;
    }
  }

  if (valMm == null) return null;

  if (settings.precipUnit === 'inch') {
    return valMm * 0.0393701; // mm to inches
  }
  return valMm;
}

async function fetchNWSObservation(lat, lon) {
  try {
    const latRounded = Math.round(lat * 100) / 100;
    const lonRounded = Math.round(lon * 100) / 100;
    const cacheKey = `nws_stations_${latRounded}_${lonRounded}`;
    const cacheTsKey = `${cacheKey}_ts`;
    let stationIds = null;

    // Try to load cached station list
    try {
      stationIds = JSON.parse(localStorage.getItem(cacheKey));
    } catch { /* ignore */ }

    // Expire cached stations after 30 days
    const cacheAge = Date.now() - (parseInt(localStorage.getItem(cacheTsKey), 10) || 0);
    if (stationIds && cacheAge > 30 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(cacheKey);
      localStorage.removeItem(cacheTsKey);
      stationIds = null;
    }

    // Also clear legacy single-station cache key
    const legacyKey = `nws_station_${latRounded}_${lonRounded}`;
    if (localStorage.getItem(legacyKey)) {
      localStorage.removeItem(legacyKey);
      localStorage.removeItem(`${legacyKey}_ts`);
    }

    if (!stationIds) {
      const pointRes = await fetch(
        `https://api.weather.gov/points/${lat},${lon}`,
        { headers: { 'User-Agent': '(weather-pwa, contact@example.com)' } }
      );
      if (!pointRes.ok) return;
      const pointJson = await pointRes.json();
      const stationsUrl = pointJson.properties?.observationStations;
      if (!stationsUrl) return;

      const stationsRes = await fetch(stationsUrl, { headers: { 'User-Agent': '(weather-pwa, contact@example.com)' } });
      if (!stationsRes.ok) return;
      const stationsJson = await stationsRes.json();

      // Sort stations by distance and keep the 3 closest
      const features = stationsJson.features ?? [];
      const ranked = features
        .map(f => {
          const coords = f.geometry?.coordinates; // [lon, lat]
          if (!coords) return null;
          const dLat = (coords[1] - lat) * Math.PI / 180;
          const dLon = (coords[0] - lon) * Math.PI / 180;
          const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat * Math.PI / 180) * Math.cos(coords[1] * Math.PI / 180) *
            Math.sin(dLon / 2) ** 2;
          const dist = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          return { id: f.properties?.stationIdentifier, dist, distMiles: dist * 3959 };
        })
        .filter(s => s && s.id)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 3);

      if (ranked.length === 0) return;
      stationIds = ranked;

      localStorage.setItem(cacheKey, JSON.stringify(stationIds));
      localStorage.setItem(cacheTsKey, String(Date.now()));
    }

    // Inspect candidate stations; use primary for ground metrics and evaluate consensus for rain
    const candidates = [];
    const NWS_HEADERS = { 'User-Agent': '(weather-pwa, contact@example.com)' };
    const MAX_AGE_MS = 60 * 60 * 1000; // 60 minutes

    for (const s of stationIds) {
      const sid = typeof s === 'string' ? s : s.id;
      const sDistMiles = typeof s === 'object' && s.distMiles != null ? s.distMiles : null;
      if (!sid) continue;

      try {
        const obsRes = await fetch(
          `https://api.weather.gov/stations/${sid}/observations/latest`,
          { headers: NWS_HEADERS, cache: 'no-cache' }
        );
        if (!obsRes.ok) continue;
        const obsJson = await obsRes.json();
        const p = obsJson.properties;
        if (!p) continue;

        // Reject stale observations
        const obsTimestamp = p.timestamp ? new Date(p.timestamp) : null;
        const obsAgeMs = obsTimestamp ? Date.now() - obsTimestamp.getTime() : 0;
        if (obsAgeMs > MAX_AGE_MS) continue;

        // Validate wind direction: accept calm, light winds (<= 6 kt / 3.1 m/s), or variable winds (VRB)
        const windSpeedVal = p.windSpeed?.value;
        const isCalm = p.windSpeed?.value === 0;
        const isLightOrVariable = isCalm || (windSpeedVal != null && (
          (p.windSpeed?.unitCode?.includes('m_s') && windSpeedVal <= 3.1) ||
          (p.windSpeed?.unitCode?.includes('km_h') && windSpeedVal <= 11) ||
          (p.windSpeed?.unitCode?.includes('knot') && windSpeedVal <= 6)
        )) || /VRB/i.test(p.rawMessage || '');

        const hasWindDir = p.windDirection?.value != null;
        if (!hasWindDir && !isLightOrVariable) continue;

        const nwsWindSpeed = parseNWSValue(p.windSpeed, 'wind');
        const nwsWindDir = (nwsWindSpeed === 0 || p.windDirection?.value == null)
          ? null
          : p.windDirection.value;

        const parsedPrecip = parseNWSPrecip(p.precipitationLastHour, p.rawMessage);
        const parsedCode = parseNWSObservationCode(p);
        const hasPNO = /PNO|P\$/i.test(p.rawMessage || '');

        candidates.push({
          stationId: sid,
          distMiles: sDistMiles,
          temperature: parseNWSValue(p.temperature, 'temp'),
          humidity: p.relativeHumidity?.value,
          windSpeed: nwsWindSpeed,
          windGust: parseNWSValue(p.windGust, 'wind'),
          windDirection: nwsWindDir,
          calm: nwsWindSpeed === 0,
          textDescription: p.textDescription,
          weatherCode: parsedCode,
          dewPoint: parseNWSValue(p.dewPoint, 'temp'),
          precipitation: parsedPrecip,
          pressure: parseNWSValue(p.barometricPressure, 'pressure'),
          hasPNO
        });
      } catch {
        continue;
      }
    }

    if (candidates.length === 0) {
      console.warn('No NWS station returned a complete, fresh observation');
      return;
    }

    // Station 0 is the primary station (closest by distance)
    const primary = candidates[0];

    // Multi-station consensus: if primary station reports dry/cloudy (weatherCode <= 3 or null)
    // or has an inoperative precipitation sensor (hasPNO or precipitation == null),
    // check if a neighboring candidate within 10 miles observes active precipitation (weatherCode >= 51 or precipitation > 0)
    const primaryIsDry = primary.weatherCode == null || primary.weatherCode <= 3;
    if (primaryIsDry || primary.hasPNO || primary.precipitation == null) {
      const rainCandidate = candidates.slice(1).find(c => {
        const isNearby = c.distMiles == null || c.distMiles <= 10;
        const hasRain = (c.weatherCode != null && c.weatherCode >= 51) || (c.precipitation != null && c.precipitation > 0);
        return isNearby && hasRain;
      });

      if (rainCandidate) {
        if (rainCandidate.weatherCode != null && rainCandidate.weatherCode >= 51) {
          primary.weatherCode = rainCandidate.weatherCode;
        }
        if (rainCandidate.precipitation != null && rainCandidate.precipitation > 0) {
          primary.precipitation = rainCandidate.precipitation;
        }
        if (rainCandidate.textDescription) {
          primary.textDescription = rainCandidate.textDescription;
        }
        primary.precipStation = rainCandidate.stationId;
      }
    }

    latestNWSObservation = primary;

    if (latestWeatherData && currentLocation) {
      renderCurrent(latestWeatherData, currentLocation.name);
    }
  } catch (err) {
    console.warn('NWS Observations fetch failed:', err);
  }
}

function renderHourly(data) {
  const list = $('hourlyList');
  const fragment = document.createDocumentFragment();

  const now = new Date();
  const offset = data.utc_offset_seconds ?? 0;
  const times = data.hourly.time;
  // Find the index of the current hour
  let startIdx = findCurrentTimeIndex(times, offset, now);

  // Only show hourly AQI when WAQI current reading is severe (>= 100)
  const waqiCurrent = data.aqi?.current?.us_aqi;
  const showHourlyAqi = waqiCurrent >= 100;

  const currentCode = deriveCurrentCode(data, latestNWSObservation);
  const isCurrentlyRaining = (
    (latestNWSObservation?.precipitation != null && latestNWSObservation.precipitation > 0) ||
    (latestNWSObservation?.weatherCode >= 51 && latestNWSObservation?.weatherCode <= 99) ||
    (data.current?.precipitation != null && data.current.precipitation > 0) ||
    ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].includes(currentCode))
  );

  // Show next 24 hours
  const count = Math.min(24, times.length - startIdx);
  for (let i = 0; i < count; i++) {
    const idx = startIdx + i;
    const dt = new Date(times[idx]);
    let precip = data.hourly.precipitation_probability[idx] ?? 0;
    if (i === 0 && isCurrentlyRaining) {
      precip = Math.max(precip, 100);
    }
    const cape = data.hourly.cape?.[idx] ?? 0;
    const code = data.hourly.weather_code[idx];

    // Find matching AQI hourly data (gated by WAQI current reading)
    let hourlyAqi = null;
    let hourlyPm25 = null;
    if (showHourlyAqi && data.aqi && data.aqi.hourly) {
      const timeStr = times[idx];
      const aqiIdx = data.aqi.hourly.time.indexOf(timeStr);
      if (aqiIdx !== -1) {
        hourlyAqi = data.aqi.hourly.us_aqi[aqiIdx];
        hourlyPm25 = data.aqi.hourly.pm2_5[aqiIdx];
      }
    }

    let icon = getHourlyIcon(code, precip, cape);
    if (i === 0 && isCurrentlyRaining && ['☀️', '🌤️', '⛅', '☁️'].includes(icon)) {
      icon = weatherInfo(currentCode)[0];
    }
    const isRainOrStormIcon = ['⛈️', '🌧️', '🌦️', '🌨️'].includes(icon);
    if (hourlyAqi != null && (hourlyAqi >= 100 || hourlyPm25 >= 35) && [0, 1, 2, 3, 45, 48].includes(code) && !isRainOrStormIcon) {
      icon = '😶‍🌫️';
    }

    const temp = Math.round(data.hourly.temperature_2m[idx]);
    const wind = Math.round(data.hourly.wind_speed_10m[idx]);
    const wdir = windDirection(data.hourly.wind_direction_10m[idx]);

    let aqiHtml = '';
    let aqiTooltip = '';
    if (hourlyAqi != null && (hourlyAqi >= 100 || hourlyPm25 >= 35)) {
      let aqiColor = '#81c784'; // Good
      if (hourlyAqi > 300) aqiColor = '#7e0023';
      else if (hourlyAqi > 200) aqiColor = '#8f3f97';
      else if (hourlyAqi > 150) aqiColor = 'var(--storm-severe)';
      else if (hourlyAqi > 100) aqiColor = 'var(--storm)';
      else if (hourlyAqi > 50) aqiColor = '#ffeb3b';

      aqiHtml = `<div class="h-aqi" style="font-size: 10px; margin-top: 6px; color: ${aqiColor}; font-weight: 500;">AQI ${hourlyAqi}</div>`;
      aqiTooltip = ` · Air Quality: AQI ${hourlyAqi}`;
    }

    const div = document.createElement('div');
    div.className = 'hourly-item';
    div.title = `Wind: ${wind} ${wdir} · Precip Prob: ${precip}%${aqiTooltip}`;
    div.innerHTML = `
      <div class="hour">${i === 0 ? 'Now' : dt.toLocaleTimeString('en-US', { hour: 'numeric' })}</div>
      <div class="h-icon">${icon}</div>
      <div class="h-temp">${temp}°</div>
      <div class="h-precip${precip < 10 ? ' low-precip' : ''}"><span class="material-icons">water_drop</span> ${precip}%</div>
      <div class="h-wind"><span class="material-icons">air</span> ${wind} ${wdir}</div>
      ${aqiHtml}
    `;
    fragment.appendChild(div);
  }

  list.replaceChildren(fragment);
  hourlyEl.classList.remove('hidden');
}

/**
 * Calculates a meteorologically accurate daily probability of precipitation (PoP).
 *
 * Open-Meteo's `precipitation_probability_max` is only the peak single-hour probability,
 * which significantly underestimates multi-hour and synoptic rain events (e.g., Nor'easters
 * where every hour has 50% chance, yielding ~100% odds of measurable rain across the day).
 *
 * This function computes:
 * 1. An autocorrelated event probability using 4-hour decorrelation blocks across the day.
 * 2. An empirical confidence floor based on expected precipitation accumulation (precipitation_sum)
 *    and precipitation duration (precipitation_hours).
 * 3. Ground observation truth: if it is today and active rain is verified right now, PoP is 100%.
 */
function calculateDailyPoP(data, dayIdx, dayStr, isTodayRaining = false) {
  if (dayIdx === 0 && isTodayRaining) {
    return 100;
  }

  const pMax = data.daily?.precipitation_probability_max?.[dayIdx] ?? 0;
  const pSum = data.daily?.precipitation_sum?.[dayIdx] ?? 0;
  const pHours = data.daily?.precipitation_hours?.[dayIdx] ?? 0;

  // Convert sum to mm for standard thresholding (Open-Meteo returns in requested precipUnit)
  const isInch = settings.precipUnit === 'inch';
  const sumMm = isInch ? pSum * 25.4 : pSum;

  const hourlyTimes = data.hourly?.time || [];
  const hourlyProbs = data.hourly?.precipitation_probability || [];
  const dayStart = dayStr + 'T00:00';
  const dayEnd = dayStr + 'T23:00';

  // Group into 6 x 4-hour blocks: [0-3], [4-7], [8-11], [12-15], [16-19], [20-23]
  const blocks = [0, 0, 0, 0, 0, 0];
  let hoursFound = 0;

  for (let h = 0; h < hourlyTimes.length; h++) {
    const t = hourlyTimes[h];
    if (t >= dayStart && t <= dayEnd) {
      hoursFound++;
      const hourNum = parseInt(t.slice(11, 13), 10);
      const blockIdx = Math.min(5, Math.floor(hourNum / 4));
      const prob = hourlyProbs[h] ?? 0;
      if (prob > blocks[blockIdx]) {
        blocks[blockIdx] = prob;
      }
    }
  }

  // If no hourly data for this day, fallback to pMax or volume thresholds
  let blockProb = pMax;
  if (hoursFound > 0) {
    // Cumulative probability across 4-hour decorrelated blocks: 1 - Prod(1 - P_k)
    let noRainProb = 1.0;
    for (let k = 0; k < 6; k++) {
      noRainProb *= (1 - (blocks[k] / 100));
    }
    blockProb = (1 - noRainProb) * 100;
  }

  // Volume & duration confidence floors
  let volumeFloor = 0;
  if (sumMm >= 10) volumeFloor = 95;       // >= ~0.40 in: virtually guaranteed rain
  else if (sumMm >= 5) volumeFloor = 90;  // >= ~0.20 in: high confidence
  else if (sumMm >= 2.5) volumeFloor = 80;// >= ~0.10 in: steady rain expected
  else if (sumMm >= 1.0) volumeFloor = 65;// >= ~0.04 in: measurable rain expected
  else if (sumMm > 0.2) volumeFloor = 40;

  let durationFloor = 0;
  if (pHours >= 8) durationFloor = 90;
  else if (pHours >= 5) durationFloor = 80;
  else if (pHours >= 3) durationFloor = 65;

  let dailyProb = Math.max(blockProb, volumeFloor, durationFloor, pMax);

  // If literally no rain is projected anywhere in the day
  if (pMax === 0 && pSum === 0 && pHours === 0) {
    dailyProb = 0;
  }

  return Math.min(100, Math.max(0, Math.round(dailyProb)));
}

function renderDaily(data) {
  const list = $('dailyList');

  // Capture which day index is currently expanded before rebuilding
  const expandedRow = list.querySelector('.daily-row.daily-expanded');
  let expandedIdx = -1;
  if (expandedRow) {
    const wrapper = expandedRow.closest('.daily-wrapper');
    expandedIdx = Array.from(list.children).indexOf(wrapper);
  }

  const currentCode = deriveCurrentCode(data, latestNWSObservation);
  const isTodayRaining = (
    (latestNWSObservation?.precipitation != null && latestNWSObservation.precipitation > 0) ||
    (latestNWSObservation?.weatherCode >= 51 && latestNWSObservation?.weatherCode <= 99) ||
    (data.current?.precipitation != null && data.current.precipitation > 0) ||
    ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].includes(currentCode))
  );

  const fragment = document.createDocumentFragment();
  const days = data.daily.time;
  const hourlyTimes = data.hourly.time;

  for (let i = 0; i < days.length; i++) {
    const dt = new Date(days[i] + 'T00:00:00');
    const dPrecip = calculateDailyPoP(data, i, days[i], isTodayRaining);
    const icon = getDailyIcon(data, days[i], dPrecip);
    const high = Math.round(data.daily.temperature_2m_max[i]);
    const low = Math.round(data.daily.temperature_2m_min[i]);
    const dWind = Math.round(data.daily.wind_speed_10m_max[i]);
    // Find wind direction at the hour with peak wind speed for this day
    const dayStart = days[i] + 'T00:00';
    const dayEnd = days[i] + 'T23:00';
    let peakWindSpeed = -1;
    let peakWindDir = data.daily.wind_direction_10m_dominant[i];
    for (let h = 0; h < hourlyTimes.length; h++) {
      if (hourlyTimes[h] >= dayStart && hourlyTimes[h] <= dayEnd) {
        if (data.hourly.wind_speed_10m[h] > peakWindSpeed) {
          peakWindSpeed = data.hourly.wind_speed_10m[h];
          peakWindDir = data.hourly.wind_direction_10m[h];
        }
      }
    }
    const dDir = windDirection(peakWindDir);

    const dayName = i === 0
      ? 'Today'
      : dt.toLocaleDateString('en-US', { weekday: 'short' });
    const dateStr = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const wrapper = document.createElement('div');
    wrapper.className = 'daily-wrapper';

    const coldThreshold = settings.unit === 'fahrenheit' ? 35 : 2;
    const hotThreshold = settings.unit === 'fahrenheit' ? 85 : 30;
    const lowClass = low < coldThreshold ? ' temp-cold' : '';
    const highClass = high > hotThreshold ? ' temp-hot' : '';

    const div = document.createElement('div');
    div.className = 'daily-row';
    if (i < 5) div.classList.add('daily-expandable');
    div.innerHTML = `
      <div class="daily-day">${dayName}<div class="daily-date">${dateStr}</div></div>
      <div class="daily-icon">${icon}</div>
      <div class="daily-temps"><span class="daily-low${lowClass}">${low}°</span><span class="daily-high${highClass}">${high}°</span></div>
      <div class="daily-precip${dPrecip < 10 ? ' low-precip' : ''}"><span class="material-icons">water_drop</span> ${dPrecip}%</div>
      <div class="daily-wind"><span class="material-icons">air</span><span class="dw-speed">${dWind} ${windLabel()}</span><span class="dw-dir">${dDir}</span></div>
    `;

    wrapper.appendChild(div);

    if (i < 5) {
      const detail = document.createElement('div');
      detail.className = 'daily-hourly hidden';
      wrapper.appendChild(detail);

      div.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = !detail.classList.contains('hidden');
        // Close any other open panels
        list.querySelectorAll('.daily-hourly').forEach((el) => el.classList.add('hidden'));
        list.querySelectorAll('.daily-row').forEach((el) => el.classList.remove('daily-expanded'));
        if (!isOpen) {
          detail.classList.remove('hidden');
          div.classList.add('daily-expanded');
          if (!detail.dataset.loaded) {
            renderDayHourly(detail, data, days[i]);
            detail.dataset.loaded = '1';
          }
        }
      });
    }

    fragment.appendChild(wrapper);
  }

  list.replaceChildren(fragment);

  // Re-open the previously expanded day with fresh data
  if (expandedIdx >= 0) {
    const wrappers = list.querySelectorAll('.daily-wrapper');
    if (wrappers[expandedIdx]) {
      const row = wrappers[expandedIdx].querySelector('.daily-row.daily-expandable');
      const detail = wrappers[expandedIdx].querySelector('.daily-hourly');
      if (row && detail) {
        detail.classList.remove('hidden');
        row.classList.add('daily-expanded');
        renderDayHourly(detail, data, days[expandedIdx]);
        detail.dataset.loaded = '1';
      }
    }
  }

  dailyEl.classList.remove('hidden');
}

function renderDayHourly(container, data, dayStr) {
  const times = data.hourly.time;
  const dayStart = dayStr + 'T00:00';
  const dayEnd = dayStr + 'T23:00';
  const scroll = document.createElement('div');
  scroll.className = 'hourly-scroll';

  const waqiCurrent = data.aqi?.current?.us_aqi;
  const showHourlyAqi = waqiCurrent >= 100;
  const offset = data.utc_offset_seconds ?? 0;
  const now = new Date();
  const currentHourIdx = findCurrentTimeIndex(times, offset, now);
  const currentCode = deriveCurrentCode(data, latestNWSObservation);
  const isCurrentlyRaining = (
    (latestNWSObservation?.precipitation != null && latestNWSObservation.precipitation > 0) ||
    (latestNWSObservation?.weatherCode >= 51 && latestNWSObservation?.weatherCode <= 99) ||
    (data.current?.precipitation != null && data.current.precipitation > 0) ||
    ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].includes(currentCode))
  );

  for (let idx = 0; idx < times.length; idx++) {
    if (times[idx] < dayStart || times[idx] > dayEnd) continue;
    const dt = new Date(times[idx]);
    let precip = data.hourly.precipitation_probability[idx] ?? 0;
    if (idx === currentHourIdx && isCurrentlyRaining) {
      precip = Math.max(precip, 100);
    }
    const cape = data.hourly.cape?.[idx] ?? 0;
    const code = data.hourly.weather_code[idx];

    // Find matching AQI hourly data (gated by WAQI current reading)
    let hourlyAqi = null;
    let hourlyPm25 = null;
    if (showHourlyAqi && data.aqi && data.aqi.hourly) {
      const timeStr = times[idx];
      const aqiIdx = data.aqi.hourly.time.indexOf(timeStr);
      if (aqiIdx !== -1) {
        hourlyAqi = data.aqi.hourly.us_aqi[aqiIdx];
        hourlyPm25 = data.aqi.hourly.pm2_5[aqiIdx];
      }
    }

    let icon = getHourlyIcon(code, precip, cape);
    if (idx === currentHourIdx && isCurrentlyRaining && ['☀️', '🌤️', '⛅', '☁️'].includes(icon)) {
      icon = weatherInfo(currentCode)[0];
    }
    const isRainOrStormIcon = ['⛈️', '🌧️', '🌦️', '🌨️'].includes(icon);
    if (hourlyAqi != null && (hourlyAqi >= 100 || hourlyPm25 >= 35) && [0, 1, 2, 3, 45, 48].includes(code) && !isRainOrStormIcon) {
      icon = '😶‍🌫️';
    }

    const temp = Math.round(data.hourly.temperature_2m[idx]);
    const wind = Math.round(data.hourly.wind_speed_10m[idx]);
    const wdir = windDirection(data.hourly.wind_direction_10m[idx]);

    let aqiHtml = '';
    let aqiTooltip = '';
    if (hourlyAqi != null && (hourlyAqi >= 100 || hourlyPm25 >= 35)) {
      let aqiColor = '#81c784'; // Good
      if (hourlyAqi > 300) aqiColor = '#7e0023';
      else if (hourlyAqi > 200) aqiColor = '#8f3f97';
      else if (hourlyAqi > 150) aqiColor = 'var(--storm-severe)';
      else if (hourlyAqi > 100) aqiColor = 'var(--storm)';
      else if (hourlyAqi > 50) aqiColor = '#ffeb3b';

      aqiHtml = `<div class="h-aqi" style="font-size: 10px; margin-top: 6px; color: ${aqiColor}; font-weight: 500;">AQI ${hourlyAqi}</div>`;
      aqiTooltip = ` · Air Quality: AQI ${hourlyAqi}`;
    }

    const div = document.createElement('div');
    div.className = 'hourly-item';
    div.title = `Wind: ${wind} ${wdir} · Precip Prob: ${precip}%${aqiTooltip}`;
    div.innerHTML = `
      <div class="hour">${dt.toLocaleTimeString('en-US', { hour: 'numeric' })}</div>
      <div class="h-icon">${icon}</div>
      <div class="h-temp">${temp}°</div>
      <div class="h-precip${precip < 10 ? ' low-precip' : ''}"><span class="material-icons">water_drop</span> ${precip}%</div>
      <div class="h-wind"><span class="material-icons">air</span> ${wind} ${wdir}</div>
      ${aqiHtml}
    `;
    scroll.appendChild(div);
  }

  container.appendChild(scroll);
}

function updateFavicon(emoji) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.font = '28px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(emoji, 16, 16);

    const dataUrl = canvas.toDataURL('image/png');
    const links = document.querySelectorAll("link[rel='icon'], link[rel='shortcut icon']");
    links.forEach(link => {
      link.href = dataUrl;
    });
  } catch (e) {
    console.error('Failed to update favicon:', e);
  }
}

// ── Live Rain Radar Controller ──
let leafletLoadingPromise = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletLoadingPromise) return leafletLoadingPromise;

  leafletLoadingPromise = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(link);

    const script = document.createElement('script');
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.onload = () => resolve(window.L);
    script.onerror = () => {
      leafletLoadingPromise = null;
      reject(new Error('Failed to load Leaflet library'));
    };
    document.head.appendChild(script);
  });

  return leafletLoadingPromise;
}

let radarMap = null;
let radarMarker = null;
let radarPastFrames = []; // RainViewer observed past frames: { time, path, layer, isForecast: false }
let radarTileLayers = []; // active slice of frames for current range
let radarRangeMode = '2h'; // '1h' | '2h'
let currentRadarIndex = 0;
let radarPlayInterval = null;
let isRadarPlaying = false;
let isRadarDismissed = false;
let radarApiData = null;
let radarApiLastFetch = 0;
const RADAR_API_TTL = 2 * 60 * 1000;

function stopRadarAnimation() {
  if (radarPlayInterval) {
    clearInterval(radarPlayInterval);
    radarPlayInterval = null;
  }
  isRadarPlaying = false;
  if (radarPlayIcon) radarPlayIcon.textContent = 'play_arrow';
}

function startRadarAnimation() {
  if (radarTileLayers.length <= 1) return;
  stopRadarAnimation();
  isRadarPlaying = true;
  if (radarPlayIcon) radarPlayIcon.textContent = 'pause';

  radarPlayInterval = setInterval(() => {
    let nextIdx = currentRadarIndex + 1;
    if (nextIdx >= radarTileLayers.length) {
      nextIdx = 0;
    }
    showRadarFrame(nextIdx);
  }, 750);
}

function renderRadarTicks() {
  if (!radarTimelineTicks) return;
  radarTimelineTicks.innerHTML = '';
  const total = radarTileLayers.length;
  if (!total) return;

  const targetCount = Math.min(5, total);
  const indices = [];
  if (targetCount === 1) {
    indices.push(0);
  } else {
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.round((i * (total - 1)) / (targetCount - 1));
      if (!indices.includes(idx)) indices.push(idx);
    }
  }

  const nowIdx = total - 1;

  indices.forEach((frameIdx) => {
    const frame = radarTileLayers[frameIdx];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'radar-tick-btn';
    if (frameIdx === nowIdx) {
      btn.textContent = 'Now';
      btn.classList.add('is-now');
    } else {
      const d = new Date(frame.time * 1000);
      const mins = d.getMinutes();
      btn.textContent = mins === 0
        ? d.toLocaleTimeString('en-US', { hour: 'numeric' })
        : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
    btn.addEventListener('click', () => {
      stopRadarAnimation();
      showRadarFrame(frameIdx);
    });
    radarTimelineTicks.appendChild(btn);
  });
}

function applyRadarRange(range) {
  radarRangeMode = range;
  radarRangeBtns.forEach((btn) => {
    const isActive = btn.dataset.range === range;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });

  if (!radarPastFrames.length) return;

  // Hide any currently visible layers from previous slice
  radarTileLayers.forEach((f) => {
    if (radarMap && radarMap.hasLayer(f.layer)) {
      f.layer.setOpacity(0);
    }
  });

  if (range === '1h') {
    const cutoff = radarPastFrames[radarPastFrames.length - 1].time - 3600;
    const sliced = radarPastFrames.filter(f => f.time >= cutoff);
    radarTileLayers = sliced.length >= 2 ? sliced : radarPastFrames.slice(-7);
  } else {
    radarTileLayers = radarPastFrames.slice();
  }

  const startIndex = Math.max(0, radarTileLayers.length - 1);
  if (radarScrubber) {
    radarScrubber.min = '0';
    radarScrubber.max = String(startIndex);
    radarScrubber.value = String(startIndex);
  }

  renderRadarTicks();
  showRadarFrame(startIndex);
}

function showRadarFrame(index) {
  if (!radarTileLayers.length || index < 0 || index >= radarTileLayers.length) return;
  currentRadarIndex = index;

  radarTileLayers.forEach((frame, i) => {
    if (i === index) {
      if (!radarMap.hasLayer(frame.layer)) {
        frame.layer.addTo(radarMap);
      }
      frame.layer.setOpacity(0.75);
    } else {
      if (radarMap.hasLayer(frame.layer)) {
        frame.layer.setOpacity(0);
      }
    }
  });

  if (radarScrubber) {
    radarScrubber.value = String(index);
    const pct = radarTileLayers.length > 1
      ? (index / (radarTileLayers.length - 1)) * 100
      : 100;
    radarScrubber.style.setProperty('--progress', `${pct}%`);
  }

  const activeFrame = radarTileLayers[index];
  if (activeFrame && activeFrame.time) {
    const frameDate = new Date(activeFrame.time * 1000);
    const dateStr = frameDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    });
    const timeStr = frameDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (radarTimeLabel) radarTimeLabel.textContent = `${dateStr} · ${timeStr}`;
    if (radarCompactTimeLabel) radarCompactTimeLabel.textContent = timeStr;

    const diffMins = Math.round((Date.now() - frameDate.getTime()) / 60000);
    if (radarFrameLabel) {
      if (activeFrame.isForecast || diffMins < -2) {
        radarFrameLabel.textContent = 'Forecast';
      } else if (diffMins <= 5) {
        radarFrameLabel.textContent = 'Live';
      } else {
        radarFrameLabel.textContent = `Past · -${diffMins}m`;
      }
    }
    if (radarCompactFrameLabel) {
      radarCompactFrameLabel.textContent = timeStr;
    }
  }
}

async function initOrUpdateRadar(lat, lon, locationName) {
  if (!radarCardEl) return;
  radarCardEl.classList.remove('hidden');

  try {
    const L = await loadLeaflet();
    if (!radarMap) {
      radarMap = L.map('radarMap', {
        zoomControl: true,
        attributionControl: true,
        fadeAnimation: true,
        minZoom: 3,
        maxZoom: 18
      }).setView([lat, lon], 7);

      radarMap.attributionControl.setPrefix(false);

      if (!radarMap.getPane('basemapPane')) {
        radarMap.createPane('basemapPane');
      }
      radarMap.getPane('basemapPane').style.zIndex = '100';

      if (!radarMap.getPane('radarPane')) {
        radarMap.createPane('radarPane');
      }
      radarMap.getPane('radarPane').style.zIndex = '400';
      radarMap.getPane('radarPane').style.pointerEvents = 'none';

      L.tileLayer('https://maps.rainviewer.com/styles/m2_dark/256/{z}/{x}/{y}.png', {
        pane: 'basemapPane',
        minZoom: 3,
        maxZoom: 18,
        attribution: '&copy; <a href="https://www.rainviewer.com" target="_blank" rel="noopener">RainViewer</a> &middot; &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(radarMap);

      const pinIcon = L.divIcon({
        className: 'radar-location-pin',
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });
      radarMarker = L.marker([lat, lon], { icon: pinIcon }).addTo(radarMap);
      radarMarker.bindTooltip(locationName || 'Your Location');
    } else {
      radarMap.setView([lat, lon], 7);
      if (!radarMap.getPane('basemapPane')) {
        radarMap.createPane('basemapPane');
      }
      radarMap.getPane('basemapPane').style.zIndex = '100';
      if (!radarMap.getPane('radarPane')) {
        radarMap.createPane('radarPane');
      }
      radarMap.getPane('radarPane').style.zIndex = '400';
      radarMap.getPane('radarPane').style.pointerEvents = 'none';

      if (radarMarker) {
        radarMarker.setLatLng([lat, lon]);
        radarMarker.setTooltipContent(locationName || 'Your Location');
      }
      radarMap.invalidateSize();
    }

    if (!radarApiData || Date.now() - radarApiLastFetch > RADAR_API_TTL) {
      const res = await fetch('https://api.rainviewer.com/public/weather-maps.json');
      if (res.ok) {
        radarApiData = await res.json();
        radarApiLastFetch = Date.now();
      }
    }

    if (radarApiData && radarApiData.radar?.past?.length) {
      const host = radarApiData.host || 'https://tilecache.rainviewer.com';
      const past = radarApiData.radar.past.slice(-13).map(f => ({ ...f, isForecast: false }));

      const oldTimes = new Set(radarPastFrames.map(f => f.time));
      const newTimes = new Set(past.map(f => f.time));
      const timestampsDiffer = oldTimes.size !== newTimes.size || [...newTimes].some(t => !oldTimes.has(t));

      if (timestampsDiffer) {
        radarPastFrames.forEach(f => {
          if (radarMap.hasLayer(f.layer)) radarMap.removeLayer(f.layer);
        });
        radarPastFrames = past.map(f => {
          const layer = L.tileLayer(`${host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, {
            pane: 'radarPane',
            opacity: 0,
            tileSize: 256,
            minZoom: 3,
            maxZoom: 18,
            maxNativeZoom: 7
          });
          return { time: f.time, path: f.path, layer, isForecast: false };
        });
      }

      applyRadarRange(radarRangeMode);
      setTimeout(() => radarMap && radarMap.invalidateSize(), 150);
    }
  } catch (err) {
    console.warn('Radar initialization failed:', err);
  }
}

let isRadarExpanded = false;

function toggleRadarExpand(force) {
  if (!radarCardEl) return;
  isRadarExpanded = force !== undefined ? force : !isRadarExpanded;
  radarCardEl.classList.toggle('radar-expanded', isRadarExpanded);
  document.body.classList.toggle('radar-modal-open', isRadarExpanded);
  if (expandRadarIcon) {
    expandRadarIcon.textContent = isRadarExpanded ? 'fullscreen_exit' : 'fullscreen';
  }
  if (expandRadarBtn) {
    const label = isRadarExpanded ? 'Restore view' : 'Enlarge view';
    expandRadarBtn.setAttribute('title', label);
    expandRadarBtn.setAttribute('aria-label', label);
    expandRadarBtn.blur();
  }
  setTimeout(() => {
    if (radarMap) radarMap.invalidateSize();
  }, 100);
}

function updateRadarVisibility(shouldShow) {
  if (shouldShow) {
    radarToggleBtn?.classList.remove('hidden');
    if (!isRadarDismissed && currentLocation) {
      initOrUpdateRadar(currentLocation.lat, currentLocation.lon, currentLocation.name);
    }
  } else {
    stopRadarAnimation();
    toggleRadarExpand(false);
    radarCardEl?.classList.add('hidden');
    radarToggleBtn?.classList.add('hidden');
    if (radarMap) {
      radarTileLayers.forEach(f => {
        if (radarMap.hasLayer(f.layer)) radarMap.removeLayer(f.layer);
      });
    }
  }
}

// Radar event listeners
radarToggleBtn?.addEventListener('click', (e) => {
  e.preventDefault();
  if (!radarCardEl) return;
  isRadarDismissed = false;
  if (radarCardEl.classList.contains('hidden')) {
    if (currentLocation) {
      initOrUpdateRadar(currentLocation.lat, currentLocation.lon, currentLocation.name);
    }
  }
  radarCardEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

expandRadarBtn?.addEventListener('click', () => {
  toggleRadarExpand();
});

closeRadarBtn?.addEventListener('click', () => {
  if (!radarCardEl) return;
  toggleRadarExpand(false);
  radarCardEl.classList.add('hidden');
  stopRadarAnimation();
  isRadarDismissed = true;
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isRadarExpanded) {
    toggleRadarExpand(false);
    return;
  }
  if (e.code === 'Space' || e.key === ' ') {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
      if (active !== radarScrubber) return;
    }
    if (isRadarExpanded || (!radarCardEl?.classList.contains('hidden') && radarCardEl?.contains(active))) {
      e.preventDefault();
      if (isRadarPlaying) {
        stopRadarAnimation();
      } else {
        startRadarAnimation();
      }
    }
  }
});

radarPlayBtn?.addEventListener('click', () => {
  if (isRadarPlaying) {
    stopRadarAnimation();
  } else {
    startRadarAnimation();
  }
});

radarScrubber?.addEventListener('input', (e) => {
  stopRadarAnimation();
  showRadarFrame(parseInt(e.target.value, 10) || 0);
});

radarRangeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const range = btn.dataset.range;
    if (!range || range === radarRangeMode) return;
    stopRadarAnimation();
    applyRadarRange(range);
  });
});

// ── Helpers ──
function showLoading(show) {
  loadingEl.classList.toggle('hidden', !show);
}

function showError(msg) {
  errorEl.textContent = msg;
  errorEl.classList.remove('hidden');
}

function hideError() {
  errorEl.classList.add('hidden');
}

function hideWeather() {
  currentEl.classList.add('hidden');
  hourlyEl.classList.add('hidden');
  dailyEl.classList.add('hidden');
  if (radarCardEl) {
    toggleRadarExpand(false);
    radarCardEl.classList.add('hidden');
  }
  stopRadarAnimation();
}

function showRefreshIndicator(show) {
  refreshIndicatorEl.classList.toggle('hidden', !show);
}

// ── Service Worker Registration & Auto-Update Check ──
if ('serviceWorker' in navigator) {
  let refreshing = false;
  // When a new SW takes control, reload once to serve fresh assets
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  navigator.serviceWorker.register('sw.js').then((reg) => {
    let lastSwCheck = Date.now();
    const checkSwUpdate = () => {
      // Throttle update checks to at most once every 30 seconds
      if (Date.now() - lastSwCheck > 30 * 1000) {
        lastSwCheck = Date.now();
        reg.update().catch(() => {});
      }
    };

    // Check for updates on initial launch
    reg.update().catch(() => {});

    // Check for updates whenever returning to the tab or bringing screen into focus
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkSwUpdate();
      }
    });
    window.addEventListener('focus', checkSwUpdate);
  }).catch((err) => {
    console.warn('SW registration failed:', err);
  });
}

// ── Refresh on focus (if data is stale) ──
let lastFetchTime = 0;
// Refresh if data is more than 3 minutes old while viewing, or 1 minute on return/focus
const STALE_MS = 3 * 60 * 1000;
const FOCUS_STALE_MS = 60 * 1000;

// Persist lastFetchTime so staleness survives PWA suspend/resume
try {
  const stored = localStorage.getItem('weather_last_fetch_time');
  if (stored) lastFetchTime = parseInt(stored, 10) || 0;
} catch { /* ignore */ }

function refreshWeatherIfNeeded({ maxAgeMs = FOCUS_STALE_MS } = {}) {
  if (currentLocation && Date.now() - lastFetchTime > maxAgeMs) {
    fetchWeather(currentLocation.lat, currentLocation.lon, currentLocation.name, { silent: true, force: true, maxAgeMs });
  }
}

// Refresh when user returns to the page (visibility/focus/pageshow)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    refreshWeatherIfNeeded({ maxAgeMs: FOCUS_STALE_MS });
    if (radarMap) radarMap.invalidateSize();
  } else {
    stopRadarAnimation();
  }
});

window.addEventListener('pageshow', () => {
  refreshWeatherIfNeeded({ maxAgeMs: FOCUS_STALE_MS });
});

window.addEventListener('focus', () => {
  refreshWeatherIfNeeded({ maxAgeMs: FOCUS_STALE_MS });
});

window.addEventListener('blur', () => {
  stopRadarAnimation();
});

// Periodically check every 60 seconds while open and focused on screen, refreshing if data > 3 min stale
setInterval(() => {
  if (document.visibilityState === 'visible' && document.hasFocus()) {
    refreshWeatherIfNeeded({ maxAgeMs: STALE_MS });
  }
}, 60 * 1000);

// ── Load last viewed or first saved location on startup ──
// ── Parse location from URL hash ──
function parseLocationHash() {
  const hash = location.hash.slice(1); // remove #
  if (!hash) return null;
  const parts = hash.split(',');
  if (parts.length < 2) return null;
  const lat = parseFloat(parts[0]);
  const lon = parseFloat(parts[1]);
  if (isNaN(lat) || isNaN(lon)) return null;
  const name = parts.length >= 3 ? decodeURIComponent(parts.slice(2).join(',').replace(/\+/g, ' ')) : 'Shared Location';
  return { lat, lon, name };
}

let updatingHash = false;
window.addEventListener('hashchange', () => {
  if (updatingHash) return;
  const loc = parseLocationHash();
  if (loc) fetchWeather(loc.lat, loc.lon, loc.name);
});

(async function init() {
  // Detect country-based defaults on first use
  await detectCountryDefaults();

  // URL hash takes priority (shared link)
  const hashLoc = parseLocationHash();
  if (hashLoc) {
    fetchWeather(hashLoc.lat, hashLoc.lon, hashLoc.name);
    return;
  }

  const last = localStorage.getItem('weather_last_location');
  if (last) {
    try {
      const loc = JSON.parse(last);
      fetchWeather(loc.lat, loc.lon, loc.name);
      return;
    } catch { /* fall through */ }
  } else if (savedLocations.length > 0) {
    const loc = savedLocations[0];
    fetchWeather(loc.lat, loc.lon, loc.name);
  } else {
    emptyStateEl.classList.remove('hidden');
  }
})();

// ── Activity Outlook ──
function generateActivityOutlook(data) {
  const now = new Date();
  const offset = data.utc_offset_seconds ?? 0;
  const times = data.hourly.time;
  let startIdx = findCurrentTimeIndex(times, offset, now);

  const hoursToLook = 6;
  const indices = [];
  for (let i = 0; i < hoursToLook && (startIdx + i) < times.length; i++) {
    indices.push(startIdx + i);
  }

  const windowStart = now;
  const windowEnd = new Date(now.getTime() + hoursToLook * 60 * 60 * 1000);

  // Filter latestAlerts to only those overlapping with the forecast window
  const activeAlertsInWindow = (latestAlerts || []).filter(alert => {
    const onsetTime = alert.onset ? new Date(alert.onset) : (alert.effective ? new Date(alert.effective) : now);
    const endTime = alert.ends ? new Date(alert.ends) : (alert.expires ? new Date(alert.expires) : new Date(now.getTime() + 24 * 60 * 60 * 1000));
    return onsetTime < windowEnd && endTime > windowStart;
  });

  // For the outlook, only use current AQI reading, not simulated hourly forecasts
  const maxAqiInWindow = data.aqi?.current?.us_aqi ?? 0;

  const currentObsWind = latestNWSObservation?.windSpeed ?? data.current?.wind_speed_10m ?? 0;
  const currentObsGust = latestNWSObservation?.windGust ?? data.current?.wind_gusts_10m ?? 0;
  const currentObsTemp = latestNWSObservation?.temperature ?? data.current?.temperature_2m;
  const currentObsHumidity = latestNWSObservation?.humidity ?? data.current?.relative_humidity_2m ?? 0;
  const currentObsDewPoint = latestNWSObservation?.dewPoint ?? data.current?.dew_point_2m ?? -1000;

  let maxWind = currentObsWind;
  let maxGusts = Math.max(currentObsWind, currentObsGust);
  let maxHumidity = currentObsHumidity;
  let maxDewPoint = currentObsDewPoint;
  let willRain = false;
  let willSnow = false;
  let willIce = false;
  let willStorm = false;
  let willHail = false;
  let maxCape = 0;
  let minTemp = currentObsTemp != null ? currentObsTemp : 1000;
  let maxTemp = currentObsTemp != null ? currentObsTemp : -1000;
  let overcastCount = 0;
  let cloudyCount = 0;

  let peakWindIdx = indices[0];
  let peakWindSpeedForDir = -1;

  indices.forEach(idx => {
    const wind = data.hourly.wind_speed_10m[idx];
    const gusts = data.hourly.wind_gusts_10m[idx] ?? 0;
    const precipProb = data.hourly.precipitation_probability[idx] ?? 0;
    const code = data.hourly.weather_code[idx];
    const temp = data.hourly.temperature_2m[idx];
    const cape = data.hourly.cape?.[idx] ?? 0;
    const humidity = data.hourly.relative_humidity_2m?.[idx] ?? data.current?.relative_humidity_2m ?? 0;
    const dewPoint = data.hourly.dew_point_2m?.[idx] ?? data.current?.dew_point_2m ?? -1000;

    if (wind > maxWind) maxWind = wind;
    if (gusts > maxGusts) maxGusts = gusts;
    if (humidity > maxHumidity) maxHumidity = humidity;
    if (dewPoint > maxDewPoint) maxDewPoint = dewPoint;
    if (temp < minTemp) minTemp = temp;
    if (code === 3) overcastCount++;
    else if (code === 2) cloudyCount++;
    if (temp > maxTemp) maxTemp = temp;
    if (cape > maxCape) maxCape = cape;

    if (wind > peakWindSpeedForDir) {
      peakWindSpeedForDir = wind;
      peakWindIdx = idx;
    }

    if ([95, 96, 99].includes(code)) willStorm = true;
    if ([96, 99].includes(code)) willHail = true;

    if (precipProb > 30) {
      if ([71, 73, 75, 77, 85, 86].includes(code)) willSnow = true;
      else if ([94, 95, 96, 99].includes(code)) willStorm = true;
      else if ([51, 53, 55, 61, 63, 65, 80, 81, 82, 94, 95, 96, 99].includes(code)) willRain = true;
    }

    const freezingTemp = settings.unit === 'fahrenheit' ? 32 : 0;
    if (temp <= freezingTemp && (willRain || willSnow || precipProb > 30)) {
      willIce = true;
    }
  });

  const wLabel = windLabel();
  const tLabel = unitLabel();
  const peakWindDirDeg = data.hourly.wind_direction_10m[peakWindIdx];
  const peakWindDirStr = windDirection(peakWindDirDeg);

  let html = `<div style="display:flex; flex-direction:column; gap:16px;">`;

  // 1. Temperature range & Extreme temperatures
  const isFahrenheit = settings.unit === 'fahrenheit';
  const hotThreshold = isFahrenheit ? 95 : 35; // Extreme heat
  const humidHeatTempThreshold = isFahrenheit ? 85 : 29.5; // Warm temp threshold requiring high humidity to impact outlook
  const humidHeatHumidityThreshold = 65; // Relative humidity threshold (%)
  const humidHeatDewPointThreshold = isFahrenheit ? 68 : 20; // Dew point threshold
  const coldThreshold = isFahrenheit ? 32 : 0;
  const deepFreezeThreshold = isFahrenheit ? 15 : -10;

  const isHumidHeat = maxTemp >= humidHeatTempThreshold && (maxHumidity >= humidHeatHumidityThreshold || maxDewPoint >= humidHeatDewPointThreshold);

  let tempStatus = `Lows of <strong>${Math.round(minTemp)}${tLabel}</strong> and highs of <strong>${Math.round(maxTemp)}${tLabel}</strong>.`;
  let tempAlert = "";
  if (maxTemp >= hotThreshold) {
    tempAlert = `<div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:var(--storm-severe-bg); border:1px solid var(--storm-severe-border); padding:10px 12px; border-radius:8px; margin-top:8px;">
      <strong style="color: var(--storm-severe);">Extreme Heat Warning:</strong> Peak of ${Math.round(maxTemp)}${tLabel}.
    </div>`;
  } else if (minTemp <= deepFreezeThreshold) {
    tempAlert = `<div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:rgba(79, 195, 247, 0.05); border:1px solid rgba(79, 195, 247, 0.2); padding:10px 12px; border-radius:8px; margin-top:8px;">
      <strong style="color: var(--accent);">Severe Cold Warning:</strong> Lows around ${Math.round(minTemp)}${tLabel}.
    </div>`;
  } else if (minTemp <= coldThreshold) {
    tempAlert = `<div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:rgba(255, 255, 255, 0.02); border:1px solid var(--border); padding:10px 12px; border-radius:8px; margin-top:8px;">
      <strong style="color: var(--text-muted);">Freezing Conditions:</strong> Lows dropping below freezing (${Math.round(minTemp)}${tLabel}).
    </div>`;
  }

  html += `<div>
    <h3 style="margin:0 0 6px; font-size:12px; text-transform:uppercase; color:var(--text-muted); letter-spacing:0.5px;">Temperature Forecast</h3>
    <div style="font-size:15px; line-height:1.4;">${tempStatus}</div>
    ${tempAlert}
  </div>`;

  // 2. Storm & Precipitation Risk
  let precipText = "";
  let precipSeverity = "none"; // 'severe', 'warning', 'watch', 'none'

  const hasHighInstability = maxCape >= 1000;
  const hasModerateInstability = maxCape >= 500 && maxCape < 1000;
  const precipProbMax = indices.reduce((max, idx) => Math.max(max, data.hourly.precipitation_probability[idx] ?? 0), 0);

  if (willStorm || (hasHighInstability && (willRain || precipProbMax >= 30))) {
    precipSeverity = "severe";
    const hailNote = willHail ? ' Hail is possible.' : '';
    precipText = `<strong style="color: var(--storm-severe);">Thunderstorm Threat:</strong> Active storm conditions expected in the next ${hoursToLook} hours.${hailNote} Extreme atmospheric instability (CAPE: ${Math.round(maxCape)} J/kg) detected.`;
  } else if (hasModerateInstability && (willRain || precipProbMax >= 30)) {
    precipSeverity = "warning";
    precipText = `<strong style="color: var(--storm);">Storm Potential:</strong> Elevated instability (CAPE: ${Math.round(maxCape)} J/kg) coupled with moisture creates a strong chance of convective storm development.`;
  } else if (willIce) {
    precipSeverity = "severe";
    precipText = `<strong style="color: var(--storm-severe);">Freezing Rain / Ice Alert:</strong> Icy precipitation expected with high danger of black ice on roads and pathways.`;
  } else if (willSnow) {
    precipSeverity = "warning";
    precipText = `<strong style="color: var(--storm);">Snow Forecast:</strong> Snowfall is expected in this window.`;
  } else if (willRain) {
    precipSeverity = "watch";
    precipText = `<strong style="color: var(--accent);">Rain Forecast:</strong> Steady rain is expected.`;
  } else if (hasHighInstability) {
    precipSeverity = "warning";
    precipText = `<strong style="color: var(--storm);">High Instability:</strong> The atmosphere is highly unstable (CAPE: ${Math.round(maxCape)} J/kg). While dry now, any storm cells that form are expected to escalate rapidly.`;
  } else {
    precipText = `No significant weather hazards expected.`;
  }

  let precipBg = "transparent";
  let precipBorder = "none";
  let precipPadding = "0";
  let precipRadius = "0";

  if (precipSeverity === "severe") {
    precipBg = "var(--storm-severe-bg)";
    precipBorder = "1px solid var(--storm-severe-border)";
    precipPadding = "10px 12px";
    precipRadius = "8px";
  } else if (precipSeverity === "warning") {
    precipBg = "var(--storm-bg)";
    precipBorder = "1px solid var(--storm-border)";
    precipPadding = "10px 12px";
    precipRadius = "8px";
  } else if (precipSeverity === "watch") {
    precipBg = "rgba(79, 195, 247, 0.05)";
    precipBorder = "1px solid rgba(79, 195, 247, 0.2)";
    precipPadding = "10px 12px";
    precipRadius = "8px";
  }

  html += `<div>
    <h3 style="margin:0 0 6px; font-size:12px; text-transform:uppercase; color:var(--text-muted); letter-spacing:0.5px;">Weather Hazards</h3>
    <div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:${precipBg}; border:${precipBorder}; padding:${precipPadding}; border-radius:${precipRadius};">${precipText}</div>
  </div>`;

  // 2b. Active Weather Alerts (NWS)
  if (activeAlertsInWindow && activeAlertsInWindow.length > 0) {
    const alertsList = activeAlertsInWindow.map(alert => {
      let color = "var(--storm)";
      let border = "var(--storm-border)";
      let bg = "var(--storm-bg)";
      if (alert.severity === "Extreme" || alert.severity === "Severe") {
        color = "var(--storm-severe)";
        border = "var(--storm-severe-border)";
        bg = "var(--storm-severe-bg)";
      }
      return `<div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:${bg}; border:1px solid ${border}; padding:10px 12px; border-radius:8px; margin-bottom:8px;">
        <strong style="color: ${color};">${alert.event}:</strong> ${alert.headline || alert.description?.slice(0, 120) || ''}
      </div>`;
    }).join('');

    html += `<div>
      <h3 style="margin:0 0 6px; font-size:12px; text-transform:uppercase; color:var(--text-muted); letter-spacing:0.5px;">Active Alerts</h3>
      ${alertsList}
    </div>`;
  }

  // 2c. Air Quality Outlook
  let aqiSection = "";
  if (maxAqiInWindow >= 100) {
    let aqiSeverityClass = "none";
    let aqiText = `Air quality is expected to be good (peak AQI ${maxAqiInWindow}).`;

    if (maxAqiInWindow > 300) {
      aqiSeverityClass = "severe";
      aqiText = `<strong style="color: #7e0023;">Hazardous Air Quality:</strong> Peak AQI of ${maxAqiInWindow} is expected. Everyone should avoid all outdoor physical activity.`;
    } else if (maxAqiInWindow > 200) {
      aqiSeverityClass = "severe";
      aqiText = `<strong style="color: #8f3f97;">Very Unhealthy Air Quality:</strong> Peak AQI of ${maxAqiInWindow} is expected. Active children and adults, and people with respiratory disease, should avoid all outdoor exertion.`;
    } else if (maxAqiInWindow > 150) {
      aqiSeverityClass = "severe";
      aqiText = `<strong style="color: var(--storm-severe);">Unhealthy Air Quality:</strong> Peak AQI of ${maxAqiInWindow} is expected. Outdoor activity should be limited.`;
    } else if (maxAqiInWindow > 100) {
      aqiSeverityClass = "warning";
      aqiText = `<strong style="color: var(--storm);">Unhealthy for Sensitive Groups:</strong> Peak AQI of ${maxAqiInWindow} is expected. Sensitive individuals should reduce outdoor exertion.`;
    } else if (maxAqiInWindow > 50) {
      aqiSeverityClass = "watch";
      aqiText = `Air quality is expected to be moderate (peak AQI ${maxAqiInWindow}).`;
    }

    let aqiBg = "transparent";
    let aqiBorder = "none";
    let aqiPadding = "0";
    let aqiRadius = "0";

    if (aqiSeverityClass === "severe") {
      aqiBg = "var(--storm-severe-bg)";
      aqiBorder = "1px solid var(--storm-severe-border)";
      aqiPadding = "10px 12px";
      aqiRadius = "8px";
    } else if (aqiSeverityClass === "warning") {
      aqiBg = "var(--storm-bg)";
      aqiBorder = "1px solid var(--storm-border)";
      aqiPadding = "10px 12px";
      aqiRadius = "8px";
    } else if (aqiSeverityClass === "watch") {
      aqiBg = "rgba(79, 195, 247, 0.05)";
      aqiBorder = "1px solid rgba(79, 195, 247, 0.2)";
      aqiPadding = "10px 12px";
      aqiRadius = "8px";
    }

    aqiSection = `<div>
      <h3 style="margin:0 0 6px; font-size:12px; text-transform:uppercase; color:var(--text-muted); letter-spacing:0.5px;">Air Quality Outlook</h3>
      <div style="font-size:14px; line-height:1.5; color:var(--text-muted); background:${aqiBg}; border:${aqiBorder}; padding:${aqiPadding}; border-radius:${aqiRadius};">${aqiText}</div>
    </div>`;
  }

  if (aqiSection) {
    html += aqiSection;
  }

  // 3. Wind & Activity Recommendation
  let windText = "";
  const isKmh = settings.windUnit === 'kmh';
  const isMs = settings.windUnit === 'ms';
  const isKnots = settings.windUnit === 'knots' || settings.windUnit === 'kn';

  const strongGustThreshold = isKmh ? 45 : (isMs ? 12.5 : (isKnots ? 24 : 28));
  const strongSustainedThreshold = isKmh ? 32 : (isMs ? 9 : (isKnots ? 17 : 20));
  const moderateGustThreshold = isKmh ? 29 : (isMs ? 8 : (isKnots ? 15 : 18));
  const moderateSustainedThreshold = isKmh ? 19 : (isMs ? 5.5 : (isKnots ? 10 : 12));
  const calmCeiling = isKmh ? 11 : (isMs ? 3 : (isKnots ? 6 : 7));

  const isStrongWind = maxGusts >= strongGustThreshold || maxWind >= strongSustainedThreshold;
  const isModerateWind = maxGusts >= moderateGustThreshold || maxWind >= moderateSustainedThreshold;

  if (isStrongWind) {
    windText = `Strong winds with gusts up to <strong>${Math.round(maxGusts)} ${wLabel}</strong> from the <strong>${peakWindDirStr}</strong>.`;
  } else if (isModerateWind) {
    windText = `Moderate winds with gusts to <strong>${Math.round(maxGusts)} ${wLabel}</strong> (${peakWindDirStr}).`;
  } else if (maxGusts > calmCeiling || maxWind > calmCeiling) {
    windText = `Light breeze with gusts to <strong>${Math.round(maxGusts)} ${wLabel}</strong> (${peakWindDirStr}).`;
  } else {
    windText = `Calm winds at <strong>${Math.round(maxWind)} ${wLabel}</strong> (${peakWindDirStr}).`;
  }

  // Final overall score/recommendation for outdoor sports/biking
  let rating = "Great";
  // Derive sky description from actual codes
  let skyDesc;
  if (overcastCount >= hoursToLook * 0.5) skyDesc = 'overcast skies';
  else if ((overcastCount + cloudyCount) >= hoursToLook * 0.5) skyDesc = 'partly cloudy skies';
  else skyDesc = 'clear skies';
  // Derive wind description from actual speeds
  let windDesc;
  if (isStrongWind) windDesc = 'gusty winds';
  else if (isModerateWind) windDesc = 'moderate winds';
  else if (maxGusts > calmCeiling || maxWind > calmCeiling) windDesc = 'light breeze';
  else windDesc = 'calm winds';

  let reason = `${windDesc.charAt(0).toUpperCase() + windDesc.slice(1)}, pleasant temperatures, and ${skyDesc}.`;
  let ratingColor = "#66bb6a"; // Green

  const reasons = [];

  if (precipSeverity === "severe") {
    if (willStorm) reasons.push("active thunderstorms");
    else if (willIce) reasons.push("freezing ice conditions");
    else reasons.push("severe weather hazards");
  } else if (precipSeverity === "warning") {
    if (willSnow) reasons.push("snowfall");
    else if (hasModerateInstability || hasHighInstability) reasons.push("convective storm potential");
    else reasons.push("unfavorable precipitation");
  } else if (precipSeverity === "watch") {
    if (willRain) reasons.push("rain showers");
    else if (hasHighInstability) reasons.push("atmospheric instability");
  }

  if (maxTemp >= hotThreshold) {
    reasons.push("dangerous extreme heat");
  } else if (isHumidHeat) {
    reasons.push("high heat and humidity");
  }

  if (minTemp <= deepFreezeThreshold) {
    reasons.push("dangerous severe cold");
  } else if (minTemp <= coldThreshold) {
    reasons.push("freezing temperatures");
  }

  if (isStrongWind) {
    reasons.push("gusty winds");
  } else if (isModerateWind) {
    reasons.push("moderate wind gusts");
  }

  if (maxAqiInWindow >= 200) {
    reasons.push(`very unhealthy air quality (AQI ${maxAqiInWindow})`);
  } else if (maxAqiInWindow >= 150) {
    reasons.push(`unhealthy air quality (AQI ${maxAqiInWindow})`);
  } else if (maxAqiInWindow >= 100) {
    reasons.push(`poor air quality (AQI ${maxAqiInWindow})`);
  } else if (maxAqiInWindow > 50) {
    reasons.push(`moderate air quality (AQI ${maxAqiInWindow})`);
  }

  let alertDangerous = false;
  let alertPoor = false;
  let alertFair = false;

  if (activeAlertsInWindow && activeAlertsInWindow.length > 0) {
    activeAlertsInWindow.forEach(alert => {
      const eventLower = alert.event.toLowerCase();
      const severity = alert.severity;
      const isWatch = eventLower.includes("watch");

      if (isWatch) {
        // A Watch indicates that a hazard is possible but not imminent/active.
        // Check if there is actual matching weather in the forecast window.
        let hasHazardInForecast = false;
        if (eventLower.includes("wind") || eventLower.includes("gale")) {
          hasHazardInForecast = isStrongWind || isModerateWind;
        } else if (eventLower.includes("winter") || eventLower.includes("snow") || eventLower.includes("blizzard") || eventLower.includes("freeze") || eventLower.includes("cold")) {
          hasHazardInForecast = willSnow || willIce || minTemp <= coldThreshold;
        } else {
          // Default to precipitation/storms (e.g., flood, thunderstorm, tornado watches)
          hasHazardInForecast = willRain || willStorm;
        }

        if (hasHazardInForecast) {
          alertPoor = true;
          reasons.push(`active ${alert.event}`);
        } else {
          // If the forecast is clear, the watch does not affect the rating category,
          // but we still record it so it can be listed if other conditions trigger a non-Great rating.
          reasons.push(`active ${alert.event}`);
        }
      } else {
        if (severity === "Extreme" || severity === "Severe") {
          alertDangerous = true;
          reasons.push(`active ${alert.event}`);
        } else if (severity === "Moderate" || eventLower.includes("air quality")) {
          alertPoor = true;
          reasons.push(`active ${alert.event}`);
        } else {
          alertFair = true;
          reasons.push(`active ${alert.event}`);
        }
      }
    });
  }

  const isDangerous = precipSeverity === "severe" || maxTemp >= hotThreshold || minTemp <= deepFreezeThreshold || alertDangerous || maxAqiInWindow >= 200;
  const isPoor = precipSeverity === "warning" || isStrongWind || alertPoor || maxAqiInWindow > 100;
  const isFair = precipSeverity === "watch" || isModerateWind || isHumidHeat || minTemp <= coldThreshold || alertFair || maxAqiInWindow > 50;

  if (isDangerous) {
    rating = "Dangerous";
    ratingColor = "var(--storm-severe)";
    reason = `Dangerous conditions due to ${reasons.join(' and ')}.`;
  } else if (isPoor) {
    rating = "Poor";
    ratingColor = "var(--storm)";
    reason = `Unfavorable weather due to ${reasons.join(' and ')}.`;
  } else if (isFair) {
    rating = "Fair";
    ratingColor = "var(--accent)";
    reason = `Moderate conditions due to ${reasons.join(' and ')}.`;
  }

  html += `<div>
    <h3 style="margin:0 0 6px; font-size:12px; text-transform:uppercase; color:var(--text-muted); letter-spacing:0.5px;">Activity Rating</h3>
    <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
      <span style="background:${ratingColor}; color:#0f0f23; font-size:11px; font-weight:700; text-transform:uppercase; padding:3px 8px; border-radius:4px; letter-spacing:0.5px;">${rating}</span>
      <span style="font-size:13px; color:var(--text-muted);">${windText}</span>
    </div>
    <div style="font-size:14px; line-height:1.4; color:var(--text);">${reason}</div>
  </div>`;

  html += `</div>`;
  return html;
}

if (weatherSummaryBtn) {
  weatherSummaryBtn.addEventListener('click', () => {
    if (!latestWeatherData) return;
    summaryText.innerHTML = generateActivityOutlook(latestWeatherData);
    summaryModal.classList.remove('hidden');
  });
}

if (closeSummaryBtn) {
  closeSummaryBtn.addEventListener('click', () => {
    summaryModal.classList.add('hidden');
  });
}

if (summaryModal) {
  summaryModal.addEventListener('click', (e) => {
    if (e.target === summaryModal) {
      summaryModal.classList.add('hidden');
    }
  });
}
