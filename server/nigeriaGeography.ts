import { NIGERIAN_STATES, NigerianState } from '../src/types.ts';

export interface StateGeographyEntry {
  state: NigerianState;
  capital: string;
  aliases: string[];
  /** Recognised cities, towns, LGAs, and major transport/market hubs (capital included, never assumed unless stated) */
  towns: string[];
}

export const NIGERIA_STATES_GEOGRAPHY: StateGeographyEntry[] = [
  {
    state: 'Abia',
    capital: 'Umuahia',
    aliases: ['abia', 'abia state'],
    towns: ['Umuahia', 'Aba', 'Ariaria', 'Ohafia', 'Arochukwu', 'Bende', 'Isuikwuato', 'Ukwa', 'Ngwa', 'Osisioma', 'Ubakala', 'Abiriba', 'Nkporo'],
  },
  {
    state: 'Adamawa',
    capital: 'Yola',
    aliases: ['adamawa', 'adamawa state'],
    towns: ['Yola', 'Jimeta', 'Mubi', 'Numan', 'Ganye', 'Michika', 'Hong', 'Gombi', 'Mayo Belwa', 'Song', 'Fufore'],
  },
  {
    state: 'Akwa Ibom',
    capital: 'Uyo',
    aliases: ['akwa ibom', 'akwa-ibom', 'akwa ibom state', 'aks'],
    towns: ['Uyo', 'Ikot Ekpene', 'Eket', 'Oron', 'Abak', 'Etinan', 'Ikot Abasi', 'Ibeno', 'Itu', 'Ukanafun'],
  },
  {
    state: 'Anambra',
    capital: 'Awka',
    aliases: ['anambra', 'anambra state'],
    towns: ['Awka', 'Onitsha', 'Nnewi', 'Ekwulobia', 'Ihiala', 'Nkpor', 'Obosi', 'Otuocha', 'Ogidi', 'Abagana', 'Aguata', 'Umunze', 'Agulu', 'Ozubulu', 'Okija', 'Bridgehead', 'Upper Iweka'],
  },
  {
    state: 'Bauchi',
    capital: 'Bauchi',
    aliases: ['bauchi', 'bauchi state'],
    towns: ['Bauchi', 'Azare', 'Misau', 'Jamaare', 'Katagum', 'Toro', 'Ningi', 'Alkaleri', 'Dass', 'Tafawa Balewa'],
  },
  {
    state: 'Bayelsa',
    capital: 'Yenagoa',
    aliases: ['bayelsa', 'bayelsa state'],
    towns: ['Yenagoa', 'Brass', 'Ogbia', 'Sagbama', 'Kaiama', 'Nembe', 'Amassoma', 'Otuoke', 'Ekeremor'],
  },
  {
    state: 'Benue',
    capital: 'Makurdi',
    aliases: ['benue', 'benue state'],
    towns: ['Makurdi', 'Gboko', 'Otukpo', 'Katsina-Ala', 'Vandeikya', 'Adikpo', 'Aliade', 'Oju', 'Zaki Biam'],
  },
  {
    state: 'Borno',
    capital: 'Maiduguri',
    aliases: ['borno', 'borno state'],
    towns: ['Maiduguri', 'Biu', 'Bama', 'Monguno', 'Konduga', 'Gwoza', 'Dikwa', 'Damboa', 'Chibok'],
  },
  {
    state: 'Cross River',
    capital: 'Calabar',
    aliases: ['cross river', 'cross-river', 'cross river state', 'crs'],
    towns: ['Calabar', 'Ikom', 'Ogoja', 'Obudu', 'Ugep', 'Akamkpa', 'Odukpani', 'Obubra'],
  },
  {
    state: 'Delta',
    capital: 'Asaba',
    aliases: ['delta', 'delta state'],
    towns: ['Asaba', 'Warri', 'Effurun', 'Sapele', 'Ughelli', 'Agbor', 'Abraka', 'Ozoro', 'Oleh', 'Kwale', 'Obiaruku', 'Koko', 'Burutu', 'Oghara', 'Ogwashi-Uku'],
  },
  {
    state: 'Ebonyi',
    capital: 'Abakaliki',
    aliases: ['ebonyi', 'ebonyi state'],
    towns: ['Abakaliki', 'Afikpo', 'Onueke', 'Uburu', 'Ezza', 'Ikwo', 'Ishielu', 'Ivo', 'Ohaozara'],
  },
  {
    state: 'Edo',
    capital: 'Benin City',
    aliases: ['edo', 'edo state'],
    towns: ['Benin City', 'Benin', 'Auchi', 'Ekpoma', 'Uromi', 'Igueben', 'Okada', 'Ubiaja', 'Sabongida Ora', 'Igarra', 'Uselu', 'Ring Road'],
  },
  {
    state: 'Ekiti',
    capital: 'Ado-Ekiti',
    aliases: ['ekiti', 'ekiti state'],
    towns: ['Ado-Ekiti', 'Ado Ekiti', 'Ikere-Ekiti', 'Ikere', 'Ijero', 'Ikole', 'Omuo', 'Ise-Ekiti', 'Aramoko', 'Emure', 'Ido-Ekiti'],
  },
  {
    state: 'Enugu',
    capital: 'Enugu',
    aliases: ['enugu', 'enugu state'],
    towns: ['Enugu', 'Nsukka', '9th Mile', 'Ninth Mile', 'Oji River', 'Agbani', 'Awgu', 'Udi', 'Obollo-Afor', 'Ogbete', 'Holy Ghost', 'Emene', 'Abakpa'],
  },
  {
    state: 'FCT Abuja',
    capital: 'Abuja',
    aliases: ['fct', 'fct abuja', 'abuja', 'federal capital territory'],
    towns: ['Abuja', 'Gwagwalada', 'Kubwa', 'Kuje', 'Bwari', 'Wuse', 'Garki', 'Maitama', 'Gwarinpa', 'Utako', 'Nyanya', 'Lugbe', 'Zuba', 'Jabi', 'Karu', 'Abaji', 'Kwali', 'Asokoro'],
  },
  {
    state: 'Gombe',
    capital: 'Gombe',
    aliases: ['gombe', 'gombe state'],
    towns: ['Gombe', 'Kaltungo', 'Billiri', 'Dukku', 'Bajoga', 'Dadinkowa', 'Kumo', 'Nafada'],
  },
  {
    state: 'Imo',
    capital: 'Owerri',
    aliases: ['imo', 'imo state'],
    towns: ['Owerri', 'Orlu', 'Okigwe', 'Mbaise', 'Oguta', 'Nkwerre', 'Ideato', 'Mbano', 'Ngor Okpala', 'Ohaji', 'Aboh Mbaise'],
  },
  {
    state: 'Jigawa',
    capital: 'Dutse',
    aliases: ['jigawa', 'jigawa state'],
    towns: ['Dutse', 'Hadejia', 'Kazaure', 'Gumel', 'Ringim', 'Birnin Kudu', 'Babura', 'Kafin Hausa'],
  },
  {
    state: 'Kaduna',
    capital: 'Kaduna',
    aliases: ['kaduna', 'kaduna state'],
    towns: ['Kaduna', 'Zaria', 'Kafanchan', 'Kagoro', 'Zonkwa', 'Samaru', 'Kachia', 'Sabon Gari', 'Kawo', 'Mando'],
  },
  {
    state: 'Kano',
    capital: 'Kano',
    aliases: ['kano', 'kano state'],
    towns: ['Kano', 'Wudil', 'Bichi', 'Rano', 'Gwarzo', 'Dambatta', 'Karaye', 'Sabon Gari Kano', 'Naibawa', 'Unguwa Uku'],
  },
  {
    state: 'Katsina',
    capital: 'Katsina',
    aliases: ['katsina', 'katsina state'],
    towns: ['Katsina', 'Funtua', 'Daura', 'Malumfashi', 'Kankia', 'Bakori', 'Dutsin-Ma', 'Jibia', 'Mani'],
  },
  {
    state: 'Kebbi',
    capital: 'Birnin Kebbi',
    aliases: ['kebbi', 'kebbi state'],
    towns: ['Birnin Kebbi', 'Argungu', 'Yauri', 'Zuru', 'Jega', 'Kamba', 'Bunza', 'Gwandu'],
  },
  {
    state: 'Kogi',
    capital: 'Lokoja',
    aliases: ['kogi', 'kogi state'],
    towns: ['Lokoja', 'Okene', 'Kabba', 'Idah', 'Anyigba', 'Ajaokuta', 'Ankpa', 'Dekina', 'Isanlu', 'Obajana'],
  },
  {
    state: 'Kwara',
    capital: 'Ilorin',
    aliases: ['kwara', 'kwara state'],
    towns: ['Ilorin', 'Offa', 'Jebba', 'Omu-Aran', 'Lafiagi', 'Patigi', 'Kaiama', 'Share', 'Erin-Ile'],
  },
  {
    state: 'Lagos',
    capital: 'Ikeja',
    aliases: ['lagos', 'lagos state', 'lag'],
    towns: ['Lagos', 'Ikeja', 'Lekki', 'Ajah', 'Epe', 'Ikorodu', 'Badagry', 'Festac', 'Oshodi', 'Alaba', 'Alaba International', 'Idumota', 'Mile 12', 'Yaba', 'Surulere', 'Apapa', 'Victoria Island', 'Ikoyi', 'Ojota', 'Berger', 'Mushin', 'Agege', 'Trade Fair', 'Iyana Ipaja', 'Egbeda', 'Sangotedo', 'CMS', 'Jibowu', 'Maza Maza', 'Cele'],
  },
  {
    state: 'Nasarawa',
    capital: 'Lafia',
    aliases: ['nasarawa', 'nassarawa', 'nasarawa state'],
    towns: ['Lafia', 'Keffi', 'Akwanga', 'Mararaba', 'Karu', 'Masaka', 'Doma', 'Nasarawa Eggon', 'Wamba'],
  },
  {
    state: 'Niger',
    capital: 'Minna',
    aliases: ['niger', 'niger state'],
    towns: ['Minna', 'Suleja', 'Bida', 'Kontagora', 'Mokwa', 'Lapai', 'New Bussa', 'Agaie', 'Kagara', 'Zungeru'],
  },
  {
    state: 'Ogun',
    capital: 'Abeokuta',
    aliases: ['ogun', 'ogun state'],
    towns: ['Abeokuta', 'Ijebu-Ode', 'Ijebu Ode', 'Sagamu', 'Shagamu', 'Sango Ota', 'Ota', 'Ilaro', 'Mowe', 'Ibafo', 'Redemption Camp', 'Iperu', 'Ago-Iwoye', 'Ijebu Igbo', 'Odeda'],
  },
  {
    state: 'Ondo',
    capital: 'Akure',
    aliases: ['ondo', 'ondo state'],
    towns: ['Akure', 'Ondo', 'Ondo Town', 'Owo', 'Ikare', 'Ikare-Akoko', 'Okitipupa', 'Ore', 'Ile-Oluji', 'Idanre', 'Odigbo'],
  },
  {
    state: 'Osun',
    capital: 'Osogbo',
    aliases: ['osun', 'osun state', 'oshun'],
    towns: ['Osogbo', 'Oshogbo', 'Ile-Ife', 'Ife', 'Ilesa', 'Ilesha', 'Ede', 'Iwo', 'Ikire', 'Ejigbo', 'Ikirun', 'Ila Orangun', 'Gbongan'],
  },
  {
    state: 'Oyo',
    capital: 'Ibadan',
    aliases: ['oyo', 'oyo state'],
    towns: ['Ibadan', 'Ogbomoso', 'Ogbomosho', 'Oyo', 'Oyo Town', 'Iseyin', 'Saki', 'Eruwa', 'Igboho', 'Kishi', 'Lalupon', 'Iwo Road', 'Challenge'],
  },
  {
    state: 'Plateau',
    capital: 'Jos',
    aliases: ['plateau', 'plateau state'],
    towns: ['Jos', 'Bukuru', 'Pankshin', 'Shendam', 'Langtang', 'Barkin Ladi', 'Mangu', 'Vom', 'Bokkos'],
  },
  {
    state: 'Rivers',
    capital: 'Port Harcourt',
    aliases: ['rivers', 'rivers state'],
    towns: ['Port Harcourt', 'Port-Harcourt', 'Bonny', 'Bori', 'Omoku', 'Ahoada', 'Eleme', 'Oyigbo', 'Okrika', 'Degema', 'Choba', 'Rumuokoro', 'Oil Mill', 'Waterlines'],
  },
  {
    state: 'Sokoto',
    capital: 'Sokoto',
    aliases: ['sokoto', 'sokoto state'],
    towns: ['Sokoto', 'Tambuwal', 'Gwadabawa', 'Illela', 'Wurno', 'Bodinga', 'Isa', 'Goronyo'],
  },
  {
    state: 'Taraba',
    capital: 'Jalingo',
    aliases: ['taraba', 'taraba state'],
    towns: ['Jalingo', 'Wukari', 'Takum', 'Bali', 'Gembu', 'Zing', 'Mutum Biyu', 'Serti'],
  },
  {
    state: 'Yobe',
    capital: 'Damaturu',
    aliases: ['yobe', 'yobe state'],
    towns: ['Damaturu', 'Potiskum', 'Gashua', 'Nguru', 'Geidam', 'Buni Yadi', 'Jakusko'],
  },
  {
    state: 'Zamfara',
    capital: 'Gusau',
    aliases: ['zamfara', 'zamfara state'],
    towns: ['Gusau', 'Kaura Namoda', 'Talata Mafara', 'Anka', 'Tsafe', 'Shinkafi', 'Gummi'],
  },
];

// Explicit common Nigerian transit abbreviations -> canonical town + state
const TOWN_SHORTHAND_MAP: Record<string, { town: string; state: NigerianState }> = {
  ph: { town: 'Port Harcourt', state: 'Rivers' },
  phc: { town: 'Port Harcourt', state: 'Rivers' },
  'p/h': { town: 'Port Harcourt', state: 'Rivers' },
  'port harcourt': { town: 'Port Harcourt', state: 'Rivers' },
  'port-harcourt': { town: 'Port Harcourt', state: 'Rivers' },
  lag: { town: 'Lagos', state: 'Lagos' },
  vi: { town: 'Victoria Island', state: 'Lagos' },
  abj: { town: 'Abuja', state: 'FCT Abuja' },
  abk: { town: 'Abeokuta', state: 'Ogun' },
  abkl: { town: 'Abakaliki', state: 'Ebonyi' },
  benin: { town: 'Benin City', state: 'Edo' },
  'benin city': { town: 'Benin City', state: 'Edo' },
  ife: { town: 'Ile-Ife', state: 'Osun' },
  'ile ife': { town: 'Ile-Ife', state: 'Osun' },
  oshogbo: { town: 'Osogbo', state: 'Osun' },
  ilesha: { town: 'Ilesa', state: 'Osun' },
  ogbomosho: { town: 'Ogbomoso', state: 'Oyo' },
  shagamu: { town: 'Sagamu', state: 'Ogun' },
  'ijebu ode': { town: 'Ijebu-Ode', state: 'Ogun' },
  'ado ekiti': { town: 'Ado-Ekiti', state: 'Ekiti' },
  'ikere ekiti': { town: 'Ikere-Ekiti', state: 'Ekiti' },
  '9th mile': { town: '9th Mile', state: 'Enugu' },
  'ninth mile': { town: '9th Mile', state: 'Enugu' },
  ota: { town: 'Sango Ota', state: 'Ogun' },
  'sango ota': { town: 'Sango Ota', state: 'Ogun' },
  aba: { town: 'Aba', state: 'Abia' },
  umuahia: { town: 'Umuahia', state: 'Abia' },
  onitsha: { town: 'Onitsha', state: 'Anambra' },
  nnewi: { town: 'Nnewi', state: 'Anambra' },
  awka: { town: 'Awka', state: 'Anambra' },
  owerri: { town: 'Owerri', state: 'Imo' },
  orlu: { town: 'Orlu', state: 'Imo' },
  okigwe: { town: 'Okigwe', state: 'Imo' },
  nsukka: { town: 'Nsukka', state: 'Enugu' },
  warri: { town: 'Warri', state: 'Delta' },
  asaba: { town: 'Asaba', state: 'Delta' },
  sapele: { town: 'Sapele', state: 'Delta' },
  ughelli: { town: 'Ughelli', state: 'Delta' },
  agbor: { town: 'Agbor', state: 'Delta' },
  ibadan: { town: 'Ibadan', state: 'Oyo' },
  akure: { town: 'Akure', state: 'Ondo' },
  ilorin: { town: 'Ilorin', state: 'Kwara' },
  calabar: { town: 'Calabar', state: 'Cross River' },
  uyo: { town: 'Uyo', state: 'Akwa Ibom' },
  'ikot ekpene': { town: 'Ikot Ekpene', state: 'Akwa Ibom' },
  eket: { town: 'Eket', state: 'Akwa Ibom' },
  yenagoa: { town: 'Yenagoa', state: 'Bayelsa' },
  abakaliki: { town: 'Abakaliki', state: 'Ebonyi' },
  afikpo: { town: 'Afikpo', state: 'Ebonyi' },
  makurdi: { town: 'Makurdi', state: 'Benue' },
  gboko: { town: 'Gboko', state: 'Benue' },
  otukpo: { town: 'Otukpo', state: 'Benue' },
  lokoja: { town: 'Lokoja', state: 'Kogi' },
  okene: { town: 'Okene', state: 'Kogi' },
  jos: { town: 'Jos', state: 'Plateau' },
  minna: { town: 'Minna', state: 'Niger' },
  suleja: { town: 'Suleja', state: 'Niger' },
  bida: { town: 'Bida', state: 'Niger' },
  lafia: { town: 'Lafia', state: 'Nasarawa' },
  keffi: { town: 'Keffi', state: 'Nasarawa' },
  mararaba: { town: 'Mararaba', state: 'Nasarawa' },
  zaria: { town: 'Zaria', state: 'Kaduna' },
  kafanchan: { town: 'Kafanchan', state: 'Kaduna' },
  maiduguri: { town: 'Maiduguri', state: 'Borno' },
  yola: { town: 'Yola', state: 'Adamawa' },
  mubi: { town: 'Mubi', state: 'Adamawa' },
  jalingo: { town: 'Jalingo', state: 'Taraba' },
  wukari: { town: 'Wukari', state: 'Taraba' },
  damaturu: { town: 'Damaturu', state: 'Yobe' },
  potiskum: { town: 'Potiskum', state: 'Yobe' },
  gusau: { town: 'Gusau', state: 'Zamfara' },
  'birnin kebbi': { town: 'Birnin Kebbi', state: 'Kebbi' },
  dutse: { town: 'Dutse', state: 'Jigawa' },
  hadejia: { town: 'Hadejia', state: 'Jigawa' },
  azare: { town: 'Azare', state: 'Bauchi' },
};

export function normalizeGeoText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/\bstate\b/g, ' ')
    .replace(/[.,;:/\\()\[\]{}'"`]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STATE_BY_NORM = new Map<string, NigerianState>();
const TOWN_INDEX = new Map<string, Array<{ town: string; state: NigerianState }>>();

for (const st of NIGERIAN_STATES) {
  STATE_BY_NORM.set(normalizeGeoText(st), st);
}

for (const entry of NIGERIA_STATES_GEOGRAPHY) {
  for (const alias of entry.aliases) {
    STATE_BY_NORM.set(normalizeGeoText(alias), entry.state);
  }
  for (const town of entry.towns) {
    const key = normalizeGeoText(town);
    const list = TOWN_INDEX.get(key) || [];
    if (!list.some((item) => item.state === entry.state)) {
      list.push({ town, state: entry.state });
    }
    TOWN_INDEX.set(key, list);
  }
}

for (const [abbr, target] of Object.entries(TOWN_SHORTHAND_MAP)) {
  const key = normalizeGeoText(abbr);
  const list = TOWN_INDEX.get(key) || [];
  if (!list.some((item) => item.state === target.state && normalizeGeoText(item.town) === normalizeGeoText(target.town))) {
    list.push({ town: target.town, state: target.state });
  }
  TOWN_INDEX.set(key, list);
}

export function normalizeNigerianState(rawState?: string | null): NigerianState | '' {
  const raw = String(rawState || '').trim();
  if (!raw) return '';
  const norm = normalizeGeoText(raw);
  if (!norm) return '';
  if (STATE_BY_NORM.has(norm)) {
    return STATE_BY_NORM.get(norm)!;
  }
  // Check substring match for phrases like "Abia State Nigeria"
  for (const [key, state] of STATE_BY_NORM.entries()) {
    if (key.length >= 3 && (norm === key || norm.startsWith(`${key} `) || norm.endsWith(` ${key}`))) {
      return state;
    }
  }
  return '';
}

export function lookupTownInGeography(
  rawTown?: string | null,
  hintState?: NigerianState | ''
): { town: string; state: NigerianState | '' } | null {
  const norm = normalizeGeoText(rawTown || '');
  if (!norm) return null;

  const exact = TOWN_INDEX.get(norm);
  if (exact && exact.length > 0) {
    if (hintState) {
      const matchedHint = exact.find((e) => e.state === hintState);
      if (matchedHint) return matchedHint;
    }
    if (exact.length === 1) return exact[0];
    // Multiple matches (e.g., Lagos/Kano/Enugu/Bauchi/Gombe/Kaduna/Katsina/Sokoto/Oyo):
    // When hintState is provided, pick it; otherwise return town without inventing a conflicting state unless unambiguous
    return { town: exact[0].town, state: exact.length === 1 ? exact[0].state : '' };
  }

  // Try matching multi-word town mentions inside a noisy string (e.g. "Aba Ariaria Market", "Onitsha Park")
  const padded = ` ${norm} `;
  let bestMatch: { town: string; state: NigerianState | ''; len: number } | null = null;
  for (const [townKey, entries] of TOWN_INDEX.entries()) {
    if (townKey.length < 3) continue;
    if (padded.includes(` ${townKey} `)) {
      const picked = hintState ? entries.find((e) => e.state === hintState) || entries[0] : entries[0];
      if (!bestMatch || townKey.length > bestMatch.len) {
        bestMatch = {
          town: picked.town,
          state: hintState || (entries.length === 1 ? picked.state : ''),
          len: townKey.length,
        };
      }
    }
  }
  if (bestMatch) {
    return { town: bestMatch.town, state: bestMatch.state };
  }

  return null;
}

/**
 * Resolves destination town and Nigerian state without EVER assuming a state capital
 * when the town is missing or different from the capital.
 */
export function resolveNigerianDestination(input: {
  rawTown?: string | null;
  rawState?: string | null;
  fallbackText?: string | null;
}): { town: string; state: NigerianState | ''; display: string } {
  const rawTown = String(input.rawTown || '').trim();
  const rawState = String(input.rawState || '').trim();
  const fallbackText = String(input.fallbackText || '').trim();

  let state: NigerianState | '' = normalizeNigerianState(rawState);

  // Guard: Did upstream place a state name ("Abia State") into rawTown?
  const townLooksExplicitlyLikeState = /\bstate\b/i.test(rawTown);
  const stateFromTownField = normalizeNigerianState(rawTown);

  let town = rawTown;

  // Handle "Aba, Abia" or "Aba / Abia State" inside rawTown
  if (rawTown.includes(',') || rawTown.includes('/')) {
    const parts = rawTown
      .split(/[,/]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const secondAsState = normalizeNigerianState(parts[parts.length - 1]);
      if (secondAsState) {
        if (!state) state = secondAsState;
        town = parts.slice(0, -1).join(', ').trim();
      }
    }
  }

  // If rawTown is purely "<State> State" and there is no distinct town, clear town rather than treating state label as town
  if (townLooksExplicitlyLikeState && stateFromTownField) {
    if (!state) state = stateFromTownField;
    town = '';
  }

  // Check if town matches a known Nigerian town (including shorthand like PH -> Port Harcourt)
  const geoTown = lookupTownInGeography(town, state);
  if (geoTown) {
    // Only overwrite town with canonical spelling if it wasn't just a homonym state-capital trap when state was empty
    town = geoTown.town;
    if (!state && geoTown.state) {
      state = geoTown.state;
    }
  } else if (stateFromTownField && !geoTown && !state) {
    // E.g. rawTown was "Rivers" or "Anambra" (non-capital state name) -> treat as state, not town!
    state = stateFromTownField;
    town = '';
  }

  // If still missing town or state, scan fallbackText cleanly
  if ((!town || !state) && fallbackText) {
    const tokens = fallbackText.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    for (const segment of tokens) {
      if (!state) {
        const segState = normalizeNigerianState(segment);
        if (segState) state = segState;
      }
      if (!town) {
        const segTown = lookupTownInGeography(segment, state);
        // Avoid confusing a bare state phrase ("Abia State") with its capital or same-name town if "state" is attached
        if (segTown && !/\bstate\b/i.test(segment)) {
          town = segTown.town;
          if (!state && segTown.state) state = segTown.state;
        }
      }
    }
  }

  // Clean stray "State" suffix from town if any remains
  if (town) {
    town = town.replace(/\bstate\b/gi, '').replace(/[,\s]+$/, '').trim();
    const townAsPureNonHomonymState = normalizeNigerianState(town);
    if (townAsPureNonHomonymState) {
      const entry = NIGERIA_STATES_GEOGRAPHY.find((g) => g.state === townAsPureNonHomonymState);
      const isHomonymStateCapital = entry && normalizeGeoText(entry.capital) === normalizeGeoText(town);
      if (!isHomonymStateCapital) {
        if (!state) state = townAsPureNonHomonymState;
        town = '';
      }
    }
  }

  const display = town && state ? `${town}, ${state} State` : town || (state ? `${state} State` : '');
  return { town, state, display };
}

export function getNigerianStatesReferencePrompt(): string {
  return NIGERIA_STATES_GEOGRAPHY.map(
    (g) => `${g.state} (Capital: ${g.capital}; Major Towns/Hubs: ${g.towns.slice(0, 8).join(', ')})`
  ).join('\n');
}
