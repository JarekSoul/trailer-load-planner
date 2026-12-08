/**
 * DocDestinationRepository
 * Manages the list of destinations shown in the Documentación tab.
 *
 * Pre-seeded with the GM destinations from the code list.
 * The user can add, rename, or remove custom destinations.
 */

const STORAGE_KEY = 'tlp_doc_destinations_v1';
/** Destinos agregados al seed después de la primera versión: se añaden una sola vez. */
const LATE_SEEDS_KEY = 'tlp_doc_destinations_late_seeds_v1';
const LATE_SEED_IDS = ['fort_wayne'];

export interface DocDestination {
  /** Unique stable ID (slug derived on creation; never changes). */
  id: string;
  /** Display name shown in the UI. */
  name: string;
  /** Whether this was seeded automatically (true) or added by the user (false). */
  seeded: boolean;
}

/** The 9 canonical GM destinations seeded on first load. */
const DEFAULT_DESTINATIONS: Omit<DocDestination, 'seeded'>[] = [
  // Mexico
  { id: 'silao', name: 'GM SILAO' },
  { id: 'san_luis_potosi', name: 'GM SAN LUIS P' },
  { id: 'ramos', name: 'GM' },
  // USA
  { id: 'arlington', name: 'GM ARLINGTON' },
  { id: 'springhill', name: 'GM SPRINGHILL' },
  { id: 'factory_zero', name: 'GM FACTORY ZERO' },
  { id: 'burton', name: 'GM BURTON MI' },
  { id: 'orion', name: 'ORION' },
  { id: 'fort_wayne', name: 'GM FORT WAYNE' },
  { id: 'auburn', name: 'GM AUBURN HILLS' },
];

/**
 * Nombres de los destinos de Documentación sin escribir nada (para el planeador, Ronda 5):
 * lo guardado, o el seed si todavía no hay nada.
 */
export function readDocDestinationNames(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DocDestination[];
      if (Array.isArray(parsed)) return parsed.map((d) => (typeof d?.name === 'string' ? d.name : '')).filter(Boolean);
    }
  } catch {
    // seed
  }
  return DEFAULT_DESTINATIONS.map((d) => d.name);
}

export function loadDocDestinations(): DocDestination[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DocDestination[];
      if (Array.isArray(parsed) && parsed.length > 0) return addLateSeeds(parsed);
    }
  } catch {
    // fall through to defaults
  }
  // First load: seed the defaults
  const seeded: DocDestination[] = DEFAULT_DESTINATIONS.map((d) => ({ ...d, seeded: true }));
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
  window.localStorage.setItem(LATE_SEEDS_KEY, JSON.stringify(LATE_SEED_IDS));
  return seeded;
}

/** Agrega (una sola vez) los destinos nuevos del seed a listas ya guardadas; si el usuario
 *  los borra después, no vuelven a aparecer. */
function addLateSeeds(list: DocDestination[]): DocDestination[] {
  let done: string[] = [];
  try {
    done = JSON.parse(window.localStorage.getItem(LATE_SEEDS_KEY) ?? '[]') as string[];
  } catch {
    done = [];
  }
  const pending = LATE_SEED_IDS.filter((id) => !done.includes(id));
  if (pending.length === 0) return list;
  const next = [...list];
  for (const id of pending) {
    const def = DEFAULT_DESTINATIONS.find((d) => d.id === id);
    const exists = next.some(
      (d) => d.id === id || d.name.trim().toUpperCase() === def?.name.toUpperCase(),
    );
    if (def && !exists) next.push({ ...def, seeded: true });
  }
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.localStorage.setItem(LATE_SEEDS_KEY, JSON.stringify([...done, ...pending]));
  return next;
}

export function saveDocDestinations(destinations: DocDestination[]): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(destinations));
}

/** Add a new user-defined destination. Returns the full updated list. */
export function addDocDestination(name: string): DocDestination[] {
  const current = loadDocDestinations();
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  // Ensure unique ID even if slug collides
  const id = current.some((d) => d.id === slug) ? `${slug}_${Date.now()}` : slug;
  const updated = [...current, { id, name: name.trim(), seeded: false }];
  saveDocDestinations(updated);
  return updated;
}

/** Remove a destination by ID. Returns the full updated list. */
export function removeDocDestination(id: string): DocDestination[] {
  const updated = loadDocDestinations().filter((d) => d.id !== id);
  saveDocDestinations(updated);
  return updated;
}
